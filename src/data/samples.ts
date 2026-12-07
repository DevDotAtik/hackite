import { ActivityEntry, NotificationItem, SavedInvestigation } from '@/types/workbench';

// Initial workspace seed entries
export const INITIAL_ACTIVITY: ActivityEntry[] = [];

export const INITIAL_INVESTIGATIONS: SavedInvestigation[] = [];

export const INITIAL_NOTIFICATIONS: NotificationItem[] = [
  {
    id: 'notif-1',
    title: 'Live public sources ready',
    detail: 'DoH, RDAP, Shodan InternetDB, Globalping, MDN Observatory, MITRE CVE & OSV.dev active — $0 cost.',
    time: 'Now',
    read: false,
    tone: 'ok',
    toolId: 'osint-toolkit',
  },
  {
    id: 'notif-2',
    title: '4 paid / CLI tools grayed out',
    detail: 'Email Breach API, Active SYN Scanner, AV Sandbox & PCAP Sniffer disabled transparently.',
    time: 'Now',
    read: true,
    tone: 'info',
    toolId: 'breach-lookup',
  },
];

// Educational Phishing Awareness Scenarios (NO credential harvesting!)
export interface PhishingScenario {
  id: string;
  title: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  isPhishing: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  subject: string;
  date: string;
  previewLinkText: string;
  previewLinkHref: string;
  bodyParagraphs: string[];
  attachment?: string;
  clues: { id: string; label: string; explanation: string; isRedFlag: boolean }[];
  takeaway: string;
}

export const PHISHING_SCENARIOS: PhishingScenario[] = [
  {
    id: 'phish-1',
    title: 'Urgent SSO Password Reset',
    difficulty: 'Beginner',
    isPhishing: true,
    fromName: 'IT Security Desk',
    fromEmail: 'alerts@okta-acme-verify.xyz',
    replyTo: 'support-desk99@proton-relay.click',
    subject: '[FINAL NOTICE] Mandatory MFA Re-enrollment — 2 Hours Remaining',
    date: 'Today, 08:14 UTC',
    previewLinkText: 'https://acme.okta.com/reset-mfa',
    previewLinkHref: 'hxxps://acme-okta[.]verify-session[.]xyz/login?next=mfa',
    bodyParagraphs: [
      'Dear Team Member,',
      'Our identity system detected a synchronization conflict on your hardware token. Your VPN and email access will be automatically suspended in 2 hours unless you verify your credentials.',
      'Use the emergency portal button below immediately to avoid lockout.',
    ],
    clues: [
      { id: 'c1', label: 'Lookalike external sender domain (.xyz)', explanation: 'Sender uses okta-acme-verify.xyz rather than the company domain or official okta.com.', isRedFlag: true },
      { id: 'c2', label: 'Mismatched hyperlink destination', explanation: 'Display text shows acme.okta.com, but actual target routes to verify-session.xyz.', isRedFlag: true },
      { id: 'c3', label: 'Artificial urgency / lockout threat', explanation: 'Demanding action within 2 hours pressures recipients into skipping verification.', isRedFlag: true },
      { id: 'c4', label: 'Unrelated Reply-To address', explanation: 'Replies route to an external disposable .click domain.', isRedFlag: true },
      { id: 'c5', label: 'Timestamp formatted in UTC', explanation: 'UTC timestamps are normal across distributed engineering organizations.', isRedFlag: false },
    ],
    takeaway: 'Never trust link anchor text or urgent lockout timers. Navigate directly to your bookmarked SSO portal or confirm via out-of-band Slack/ticket.',
  },
  {
    id: 'phish-2',
    title: 'GitHub Advisory Digest',
    difficulty: 'Intermediate',
    isPhishing: false,
    fromName: 'GitHub Security',
    fromEmail: 'noreply@github.com',
    replyTo: 'noreply@github.com',
    subject: '[Dependabot] Weekly vulnerability summary for acme-org/web-api',
    date: 'Today, 07:00 UTC',
    previewLinkText: 'View alerts on github.com/acme-org/web-api/security',
    previewLinkHref: 'hxxps://github[.]com/acme-org/web-api/security/dependabot',
    bodyParagraphs: [
      'Here is your scheduled weekly digest for acme-org/web-api.',
      '1 moderate advisory was opened this week (vite transitive dependency patch available). No credentials or external downloads are required — review pull requests directly inside the repository Security tab.',
    ],
    clues: [
      { id: 'c1', label: 'Authentic aligned sender (noreply@github.com)', explanation: 'SPF, DKIM, and DMARC match github.com with matching Reply-To.', isRedFlag: false },
      { id: 'c2', label: 'Destination URL matches real domain', explanation: 'Both visible text and underlying URL resolve strictly to github.com.', isRedFlag: false },
      { id: 'c3', label: 'No urgency, credential prompt, or attachment', explanation: 'Routine automated report directing users to the standard repository UI.', isRedFlag: false },
      { id: 'c4', label: 'References specific repository name', explanation: 'Matches expected org/repo workflow subscribed by the engineer.', isRedFlag: false },
    ],
    takeaway: 'Legitimate security notifications align sender/link domains, avoid panic deadlines, and never ask you to open unexpected executables or re-enter MFA codes via email.',
  },
  {
    id: 'phish-3',
    title: 'Q2 Vendor Wire Instruction Update',
    difficulty: 'Advanced',
    isPhishing: true,
    fromName: 'Elena Vance — AP Finance',
    fromEmail: 'e.vance@northstarr-billing.com',
    replyTo: 'elena.ap.transfers@gmail.com',
    subject: 'Re: Invoice #40822 — Updated ACH routing details',
    date: 'Yesterday, 16:48 UTC',
    previewLinkText: 'Download Signed_ACH_Amendment_Q2.pdf',
    previewLinkHref: 'hxxps://docs-share[.]northstarr-billing[.]com/files/ACH_Q2.pdf.iso',
    attachment: 'Signed_ACH_Amendment_Q2.pdf.iso (2.4 MB)',
    bodyParagraphs: [
      'Hi Finance Ops,',
      'Following up on last week’s audit thread — our treasury bank completed its branch merger today. Please apply the attached amended ACH routing sheet for tomorrow’s scheduled payout of $42,800.',
      'Let me know once queued so I can close out the quarter on my side.',
    ],
    clues: [
      { id: 'c1', label: 'Single-letter typosquat (northstarr vs northstar)', explanation: 'Extra "r" mimics a trusted vendor domain at quick glance.', isRedFlag: true },
      { id: 'c2', label: 'Double-extension disk image (.pdf.iso)', explanation: 'Masquerades as a PDF while actually serving a mountable ISO payload.', isRedFlag: true },
      { id: 'c3', label: 'Free webmail Reply-To hijack', explanation: 'Classic Business Email Compromise (BEC) tactic redirecting replies to Gmail.', isRedFlag: true },
      { id: 'c4', label: 'Fake "Re:" thread prefix on banking change', explanation: 'Implies prior context to lower skepticism around wire transfers.', isRedFlag: true },
    ],
    takeaway: 'Always verify bank/ACH detail changes using a previously known phone number from your vendor master record — never reply directly to the email.',
  },
];

// Default Web Security Checklist (OWASP inspired)
export interface ChecklistItem {
  id: string;
  section: string;
  title: string;
  ref: string;
  severity: 'HIGH' | 'MED' | 'LOW';
}

export const WEB_CHECKLIST_ITEMS: ChecklistItem[] = [
  { id: 'chk-1', section: 'Recon & Surface', title: 'Enumerate subdomains, CT logs, and orphaned staging hosts', ref: 'WSTG-INFO-04', severity: 'MED' },
  { id: 'chk-2', section: 'Recon & Surface', title: 'Inspect robots.txt, sitemap.xml, /.well-known/security.txt, and JS bundles', ref: 'WSTG-INFO-03', severity: 'LOW' },
  { id: 'chk-3', section: 'Recon & Surface', title: 'Fingerprint edge proxies, frameworks, and exposed Swagger/GraphQL schemas', ref: 'WSTG-INFO-08', severity: 'MED' },
  { id: 'chk-4', section: 'Auth & Session', title: 'Verify session cookies use Secure, HttpOnly, and SameSite flags', ref: 'WSTG-SESS-02', severity: 'HIGH' },
  { id: 'chk-5', section: 'Auth & Session', title: 'Test brute-force rate limiting, MFA enforcement, and account lockout behavior', ref: 'WSTG-ATHN-03', severity: 'HIGH' },
  { id: 'chk-6', section: 'Auth & Session', title: 'Validate JWT signature checks, algorithm pinning, and expiration enforcement', ref: 'WSTG-SESS-10', severity: 'HIGH' },
  { id: 'chk-7', section: 'Access Control', title: 'Check IDOR / BOLA across object IDs on read, update, and delete routes', ref: 'WSTG-ATHZ-04', severity: 'HIGH' },
  { id: 'chk-8', section: 'Access Control', title: 'Confirm server-side role checks on privileged/admin API endpoints', ref: 'WSTG-ATHZ-02', severity: 'HIGH' },
  { id: 'chk-9', section: 'Input & Injection', title: 'Verify parameterized queries & ORM safety against SQL/NoSQL injection', ref: 'WSTG-INPV-05', severity: 'HIGH' },
  { id: 'chk-10', section: 'Input & Injection', title: 'Audit reflected/stored/DOM XSS sinks and CSP nonce enforcement', ref: 'WSTG-INPV-01', severity: 'HIGH' },
  { id: 'chk-11', section: 'Input & Injection', title: 'Check SSRF protections on webhooks, URL fetchers, and PDF generators', ref: 'WSTG-INPV-19', severity: 'HIGH' },
  { id: 'chk-12', section: 'Transport & Headers', title: 'Enforce TLS 1.2/1.3 only with HSTS preload and valid cert chain', ref: 'WSTG-CRYP-01', severity: 'MED' },
  { id: 'chk-13', section: 'Transport & Headers', title: 'Audit CORS Access-Control-Allow-Origin reflection with credentials', ref: 'WSTG-CLNT-07', severity: 'MED' },
  { id: 'chk-14', section: 'Transport & Headers', title: 'Confirm X-Content-Type-Options, frame-ancestors, and Referrer-Policy', ref: 'WSTG-CONF-07', severity: 'LOW' },
];

export const SAMPLE_EMAIL_HEADERS = `Delivered-To: secops@acme-infra.io
Received: by 2002:a05:6402:144a:b0:58a:44c1 with SMTP id p10csp812943edc;
        Sun, 12 Apr 2026 08:14:29 -0700 (PDT)
Received: from mail-relay02.okta-acme-verify.xyz (mail-relay02.okta-acme-verify.xyz. [185.220.101.44])
        by mx.google.com with ESMTPS id k19-20020a1709061b1300b00a1.123
        (version=TLS1_3 cipher=TLS_AES_256_GCM_SHA384);
        Sun, 12 Apr 2026 08:14:27 -0700 (PDT)
Received: from [10.44.0.18] (helo=worker-node-04.local)
        by mail-relay02.okta-acme-verify.xyz with ESMTP id 1rX9aB-0002Kp-41;
        Sun, 12 Apr 2026 15:14:22 +0000
Return-Path: <bounce-9921@bulk-mailer.click>
Authentication-Results: mx.google.com;
       dkim=fail header.i=@acme-infra.io header.s=s1;
       spf=softfail (google.com: domain of transitioning bounce-9921@bulk-mailer.click does not designate 185.220.101.44) smtp.mailfrom=bounce-9921@bulk-mailer.click;
       dmarc=fail (p=REJECT sp=REJECT dis=QUARANTINE) header.from=acme-infra.io
From: "IT Security Desk" <alerts@acme-infra.io>
Reply-To: "Urgent Desk" <support-desk99@proton-relay.click>
To: secops@acme-infra.io
Subject: [FINAL NOTICE] Mandatory MFA Re-enrollment
Date: Sun, 12 Apr 2026 15:14:21 +0000
Message-ID: <20260412151421.84920@mail-relay02.okta-acme-verify.xyz>`;

export const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6ImtleS0yMDI2LTAxIn0.eyJzdWIiOiJvcF85NDgyMSIsImhhbmRsZSI6Im9wZXJhdG9yIiwicm9sZSI6ImFkbWluIiwic2NvcGUiOlsicmVjb246cmVhZCIsInBlbnRlc3Q6cnVuIl0sImlzcyI6ImJsYWNrb3BzLmxvY2FsIiwiaWF0IjoxNzc1OTAwMDAwLCJleHAiOjE3OTAwMDAwMDB9.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
