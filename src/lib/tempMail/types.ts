export type MailProviderId = 'mailtm' | 'guerrilla' | 'maildrop';

export interface MailProviderInfo {
  id: MailProviderId;
  name: string;
  shortName: string;
  protocol: string;
  description: string;
  supportsCustomAlias: boolean;
  supportsDomainSelect: boolean;
  supportsDeleteInbox: boolean;
  defaultDomains: string[];
}

export const MAIL_PROVIDERS: MailProviderInfo[] = [
  {
    id: 'mailtm',
    name: 'Mail.tm Cloud',
    shortName: 'Mail.tm',
    protocol: 'REST + JWT Auth',
    description: 'Isolated JWT-authenticated cloud mailbox with full RFC-822 raw source & attachments.',
    supportsCustomAlias: true,
    supportsDomainSelect: true,
    supportsDeleteInbox: true,
    defaultDomains: [],
  },
  {
    id: 'guerrilla',
    name: 'GuerrillaMail Relay',
    shortName: 'GuerrillaMail',
    protocol: 'Session Ajax API',
    description: 'Instant multi-domain relay aliases (sharklasers.com, grr.la, guerrillamailblock.com).',
    supportsCustomAlias: true,
    supportsDomainSelect: true,
    supportsDeleteInbox: true,
    defaultDomains: [
      'guerrillamailblock.com',
      'sharklasers.com',
      'guerrillamail.com',
      'guerrillamail.net',
      'guerrillamail.org',
      'grr.la',
      'pokemail.net',
      'spam4.me',
    ],
  },
  {
    id: 'maildrop',
    name: 'Maildrop Public',
    shortName: 'Maildrop',
    protocol: 'GraphQL API',
    description: 'Zero-registration custom @maildrop.cc public inbox with SMTP envelope metadata.',
    supportsCustomAlias: true,
    supportsDomainSelect: false,
    supportsDeleteInbox: false,
    defaultDomains: ['maildrop.cc'],
  },
];

export interface TempMailbox {
  id: string;
  provider: MailProviderId;
  address: string;
  alias: string;
  domain: string;
  createdAt: string;
  token?: string;
  accountId?: string;
  password?: string;
}

export interface TempMailAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface TempMailMessageSummary {
  id: string;
  from: string;
  fromName?: string;
  to: string;
  subject: string;
  intro: string;
  date: string;
  seen: boolean;
  hasAttachments?: boolean;
  size?: number;
}

export interface TempMailMessageDetail extends TempMailMessageSummary {
  text: string;
  html: string;
  rawSource?: string;
  headersSummary?: {
    ip?: string;
    helo?: string;
    mailfrom?: string;
    rcptto?: string;
  };
  attachments?: TempMailAttachment[];
}
