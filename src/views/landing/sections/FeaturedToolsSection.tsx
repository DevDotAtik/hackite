'use client';

import React from 'react';
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import { ToolIcon } from '@/components/ui/ToolIcon';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ACTIVE_TOOLS, FEATURED_TOOLS } from '@/config/tools';
import { ToolId } from '@/types/workbench';

/** Sample targets: each card opens its tool with a real query already loaded. */
const TRY_SAMPLES: Partial<Record<ToolId, string>> = {
  'osint-toolkit': 'cloudflare.com',
  'domain-lookup': 'github.com',
  'ip-lookup': '1.1.1.1',
  'port-scanner': '45.33.32.156',
  'http-inspector': 'https://example.com/',
  'url-analyzer': 'http://okta-verify.acme-login.xyz/sso?next=https://185.220.101.44',
  'hash-generator': 'hello world',
  'base64-codec': 'Hack.I.T.E workbench',
  'temp-mail': 'secops-relay',
};

export const FeaturedToolsSection: React.FC = () => {
  const { enterWorkspace, openTool } = useWorkbench();

  return (
      <section id="featured-tools" className="scroll-mt-14 relative z-10 py-16 sm:py-20 border-b border-[#1F2A23]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-[#A3FF6F] mb-2">
                02 // Featured tools
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6F0E8]">
                Core workstation modules
              </h2>
              <p className="text-sm text-[#84958B] mt-2 max-w-xl leading-relaxed">
                Each card opens the real tool pre-loaded with a live sample target — click through and watch it work.
              </p>
            </div>
            <button
              type="button"
              onClick={() => enterWorkspace('overview')}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[#84958B] hover:text-[#A3FF6F] transition-colors cursor-pointer self-start sm:self-auto"
            >
              <span>Browse all {ACTIVE_TOOLS.length} active tools</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[#1F2A23] border border-[#1F2A23]">
            {FEATURED_TOOLS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                onClick={() => openTool(tool.id, TRY_SAMPLES[tool.id])}
                className="group text-left bg-[#0C100E] hover:bg-[#121815] p-5 transition-colors flex flex-col justify-between min-h-[178px] cursor-pointer relative overflow-hidden"
              >
                {/* Hover top accent line */}
                <span className="absolute top-0 inset-x-0 h-[2px] bg-[#A3FF6F] scale-x-0 group-hover:scale-x-100 origin-left transition-transform duration-200" />

                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <div className="w-8 h-8 rounded-[3px] bg-[#080A09] border border-[#1F2A23] group-hover:border-[#A3FF6F]/50 flex items-center justify-center text-[#84958B] group-hover:text-[#A3FF6F] transition-colors">
                      <ToolIcon name={tool.icon} className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-mono text-[#84958B] tracking-widest">
                      {tool.shortcutCode}
                    </span>
                  </div>

                  <h3 className="text-[14px] font-semibold text-[#E6F0E8] group-hover:text-[#A3FF6F] transition-colors">
                    {tool.name}
                  </h3>
                  <p className="text-xs text-[#84958B] mt-1.5 leading-relaxed line-clamp-2">
                    {tool.description}
                  </p>
                </div>

                <div className="mt-5 pt-3 border-t border-[#1F2A23]/70 flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span
                    className={
                      tool.mode === 'local' ? 'text-[#4ADE80]' : 'text-[#A3FF6F]'
                    }
                  >
                    {tool.mode === 'local' ? 'LOCAL · OFFLINE' : 'LIVE · PUBLIC'}
                  </span>
                  {TRY_SAMPLES[tool.id] && (
                    <span className="text-[#45D6FF] truncate max-w-[46%] opacity-0 group-hover:opacity-100 transition-opacity">
                      try: {TRY_SAMPLES[tool.id]!.replace(/^https:\/\//, '').slice(0, 26)}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-[#84958B] group-hover:text-[#E6F0E8] transition-colors shrink-0">
                    <span>Open</span>
                    <ChevronRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>
  );
};
