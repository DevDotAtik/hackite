'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Download,
  Mail,
  Phone,
  RefreshCw,
  Search,
  Star,
  User,
  Users,
  X,
} from 'lucide-react';
import { CopyButton } from '@/components/ui/CopyButton';
import { useAirLink } from '@/context/AirLinkContext';
import { useWorkbench } from '@/context/WorkbenchContext';
import type { DeviceContactEntry } from '@/lib/deviceLink/protocol';
import { AirLinkDateDeleteControl } from './AirLinkDateDeleteControl';
import { formatDateTime } from './airlinkHelpers';

type ContactFilter = 'all' | 'phone' | 'starred' | 'email';
type ContactSort = 'name_asc' | 'name_desc' | 'frequent' | 'recent';

function buildVcard(c: DeviceContactEntry): string {
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${c.displayName}`];
  for (const p of c.phones || []) {
    const typeUpper = (p.label || 'CELL').toUpperCase().replace(/[^A-Z]/g, '') || 'CELL';
    lines.push(`TEL;TYPE=${typeUpper}:${p.number}`);
  }
  for (const em of c.emails || []) {
    lines.push(`EMAIL:${em}`);
  }
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

export const AirLinkContactsPanel: React.FC = () => {
  const { pushToast } = useWorkbench();
  const {
    connState,
    contacts,
    contactsBusy,
    attachedDeviceId,
    selectedDeviceId,
    loadContacts,
  } = useAirLink();

  const [filterKind, setFilterKind] = useState<ContactFilter>('all');
  const [sortBy, setSortBy] = useState<ContactSort>('name_asc');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const isAttached = connState === 'paired';
  const targetDeviceId = attachedDeviceId || selectedDeviceId;

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = contacts.filter((c) => {
      if (filterKind === 'phone' && (!c.phones || c.phones.length === 0)) return false;
      if (filterKind === 'starred' && !c.starred) return false;
      if (filterKind === 'email' && (!c.emails || c.emails.length === 0)) return false;
      if (!q) return true;
      const inName = c.displayName.toLowerCase().includes(q);
      const inPhone = (c.phones || []).some((p) => p.number.toLowerCase().includes(q));
      const inEmail = (c.emails || []).some((e) => e.toLowerCase().includes(q));
      return inName || inPhone || inEmail;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'name_desc') return b.displayName.localeCompare(a.displayName);
      if (sortBy === 'frequent') {
        return (b.timesContacted || 0) - (a.timesContacted || 0) || a.displayName.localeCompare(b.displayName);
      }
      if (sortBy === 'recent') {
        return (b.syncedAt || 0) - (a.syncedAt || 0) || a.displayName.localeCompare(b.displayName);
      }
      return a.displayName.localeCompare(b.displayName);
    });
    return sorted;
  }, [contacts, filterKind, searchQuery, sortBy]);

  const selectedContact = useMemo(() => {
    if (selectedId) {
      const found = filteredAndSorted.find((c) => c.id === selectedId);
      if (found) return found;
    }
    return filteredAndSorted[0] ?? null;
  }, [filteredAndSorted, selectedId]);

  const counts = useMemo(
    () => ({
      all: contacts.length,
      phone: contacts.filter((c) => (c.phones?.length || 0) > 0).length,
      starred: contacts.filter((c) => Boolean(c.starred)).length,
      email: contacts.filter((c) => (c.emails?.length || 0) > 0).length,
    }),
    [contacts]
  );

  const exportContacts = (format: 'vcf' | 'json', single?: DeviceContactEntry) => {
    const list = single ? [single] : filteredAndSorted;
    if (list.length === 0) return;

    const isVcf = format === 'vcf';
    const content = isVcf ? list.map(buildVcard).join('\r\n') : JSON.stringify(list, null, 2);
    const blob = new Blob([content], { type: isVcf ? 'text/vcard' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = single
      ? `${single.displayName.replace(/[^a-z0-9_-]+/gi, '_') || 'contact'}.${format}`
      : `airlink-contacts-${Date.now()}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    pushToast(`Exported ${list.length} contact(s) as ${format.toUpperCase()}`, 'success');
  };

  return (
    <div className="flex-1 flex flex-col gap-3 min-h-0">
      {/* Toolbar */}
      <div className="rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3 space-y-2.5 shrink-0">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: `All (${counts.all})` },
                { id: 'phone', label: `Phone (${counts.phone})` },
                { id: 'starred', label: `Starred (${counts.starred})` },
                { id: 'email', label: `Email (${counts.email})` },
              ] as { id: ContactFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterKind(tab.id)}
                className={`px-2.5 py-1 text-[11px] font-mono rounded-[3px] border cursor-pointer ${
                  filterKind === tab.id
                    ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/15 text-[#A3FF6F]'
                    : 'border-[#1F2A23] bg-[#080A09] text-[#84958B] hover:text-[#E6F0E8]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-56 sm:flex-none">
              <Search className="w-3.5 h-3.5 text-[#84958B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, number, email..."
                className="w-full bg-[#030404] border border-[#1F2A23] rounded-[3px] pl-8 pr-7 py-1.5 text-xs font-mono text-[#E6F0E8]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#84958B] hover:text-[#E6F0E8] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center gap-1 px-2 py-1 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[11px] font-mono text-[#84958B]">
              <ArrowUpDown className="w-3 h-3 text-[#45D6FF]" />
              <select
                aria-label="Sort contacts"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ContactSort)}
                className="bg-transparent text-[#E6F0E8] focus:outline-none cursor-pointer"
              >
                <option value="name_asc" className="bg-[#0C100E]">Name A → Z</option>
                <option value="name_desc" className="bg-[#0C100E]">Name Z → A</option>
                <option value="frequent" className="bg-[#0C100E]">Most Contacted</option>
                <option value="recent" className="bg-[#0C100E]">Recently Synced</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => void loadContacts(1500, false)}
              disabled={!isAttached || contactsBusy}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#A3FF6F] hover:border-[#A3FF6F]/50 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${contactsBusy ? 'animate-spin' : ''}`} />
              <span>{contactsBusy ? 'Fetching...' : 'Get Contacts'}</span>
            </button>

            <button
              type="button"
              disabled={filteredAndSorted.length === 0}
              onClick={() => exportContacts('vcf')}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#45D6FF] hover:border-[#45D6FF]/50 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>VCF</span>
            </button>

            <button
              type="button"
              disabled={filteredAndSorted.length === 0}
              onClick={() => exportContacts('json')}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-mono rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-[#E6F0E8] hover:border-[#A3FF6F]/50 disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>JSON</span>
            </button>

            {targetDeviceId && contacts.length > 0 && (
              <AirLinkDateDeleteControl
                deviceId={targetDeviceId}
                kind="contacts"
                label="Delete by Date"
              />
            )}
          </div>
        </div>
      </div>

      {/* Master-Detail View */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-3 min-h-0">
        {/* Contacts List */}
        <div
          className={`lg:col-span-5 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-3 flex flex-col min-h-[340px] ${
            mobileDetailOpen ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-[#1F2A23] text-[10px] font-mono uppercase tracking-wider text-[#84958B] shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#A3FF6F]" />
              Contacts ({filteredAndSorted.length})
            </span>
          </div>

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
            {filteredAndSorted.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs font-mono text-[#84958B] space-y-2">
                <Users className="w-7 h-7 mx-auto text-[#84958B]/60" />
                <div>
                  {contacts.length === 0
                    ? 'No contacts synced yet. Click "Get Contacts" above (requires Contacts permission on phone).'
                    : 'No contacts match the active search or filter.'}
                </div>
              </div>
            ) : (
              filteredAndSorted.map((c, idx) => {
                const active = selectedContact?.id === c.id;
                const mainNum = c.primaryNumber || c.phones?.[0]?.number || c.emails?.[0] || 'No number';
                return (
                  <button
                    key={`${c.id || c.displayName}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedId(c.id);
                      setMobileDetailOpen(true);
                    }}
                    className={`w-full text-left p-2.5 rounded-[3px] border transition-colors cursor-pointer space-y-1 ${
                      active
                        ? 'border-[#A3FF6F]/60 bg-[#A3FF6F]/10'
                        : 'border-[#1F2A23] bg-[#080A09] hover:border-[#45D6FF]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E6F0E8] truncate">
                        <User className="w-3.5 h-3.5 text-[#45D6FF] shrink-0" />
                        <span className="truncate">{c.displayName}</span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.starred && <Star className="w-3 h-3 text-[#F5C451] fill-[#F5C451]" />}
                        {c.phones?.length > 1 && (
                          <span className="px-1 py-0.2 text-[9px] font-mono rounded-[2px] border border-[#1F2A23] bg-[#030404] text-[#84958B]">
                            {c.phones.length} nums
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-[11px] font-mono text-[#84958B] truncate">{mainNum}</div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Contact Inspector */}
        <div
          className={`lg:col-span-7 rounded-[4px] border border-[#1F2A23] bg-[#0C100E] p-4 flex flex-col min-h-[340px] ${
            mobileDetailOpen ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {mobileDetailOpen && (
            <button
              type="button"
              onClick={() => setMobileDetailOpen(false)}
              className="lg:hidden inline-flex items-center gap-1.5 text-xs font-mono text-[#45D6FF] mb-3 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Contacts</span>
            </button>
          )}

          {!selectedContact ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center text-xs font-mono text-[#84958B] space-y-2">
              <User className="w-8 h-8 text-[#84958B]/50" />
              <div>Select a contact to inspect phone numbers, emails, and vCard export.</div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#1F2A23]">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-[#E6F0E8] truncate">
                      {selectedContact.displayName}
                    </h3>
                    {selectedContact.starred && (
                      <Star className="w-4 h-4 text-[#F5C451] fill-[#F5C451] shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#84958B]">
                    Contact ID: {selectedContact.id} · Synced {formatDateTime(selectedContact.syncedAt)}
                    {selectedContact.timesContacted ? ` · Contacted ${selectedContact.timesContacted}x` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => exportContacts('vcf', selectedContact)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-[3px] border border-[#A3FF6F]/45 bg-[#A3FF6F]/10 text-[#A3FF6F] hover:bg-[#A3FF6F]/20 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Save .VCF</span>
                </button>
              </div>

              {/* Phone Numbers */}
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                  Phone Numbers ({selectedContact.phones?.length || 0})
                </div>
                {!selectedContact.phones || selectedContact.phones.length === 0 ? (
                  <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-xs font-mono text-[#84958B]">
                    No phone numbers on this contact.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedContact.phones.map((p, i) => (
                      <div
                        key={`${p.number}-${i}`}
                        className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0 font-mono">
                          <Phone className="w-3.5 h-3.5 text-[#A3FF6F] shrink-0" />
                          <a
                            href={`tel:${p.number}`}
                            className="text-xs text-[#E6F0E8] hover:text-[#A3FF6F] truncate"
                          >
                            {p.number}
                          </a>
                          {p.label && (
                            <span className="px-1.5 py-0.2 text-[9px] rounded-[2px] border border-[#1F2A23] bg-[#030404] text-[#45D6FF]">
                              {p.label}
                            </span>
                          )}
                        </div>
                        <CopyButton value={p.number} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Emails */}
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                  Email Addresses ({selectedContact.emails?.length || 0})
                </div>
                {!selectedContact.emails || selectedContact.emails.length === 0 ? (
                  <div className="p-3 rounded-[3px] border border-[#1F2A23] bg-[#080A09] text-xs font-mono text-[#84958B]">
                    No email addresses saved.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedContact.emails.map((em, i) => (
                      <div
                        key={`${em}-${i}`}
                        className="px-3 py-2 rounded-[3px] border border-[#1F2A23] bg-[#080A09] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0 font-mono">
                          <Mail className="w-3.5 h-3.5 text-[#45D6FF] shrink-0" />
                          <a
                            href={`mailto:${em}`}
                            className="text-xs text-[#E6F0E8] hover:text-[#45D6FF] truncate"
                          >
                            {em}
                          </a>
                        </div>
                        <CopyButton value={em} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
