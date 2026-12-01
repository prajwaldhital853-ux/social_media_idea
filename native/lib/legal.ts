// The four legal documents, carried verbatim from the site's pages so the app
// and the website say the same thing.

export interface LegalSection {
  h: string;
  paras?: string[];
  list?: string[];
}

export interface LegalDocData {
  updated: string;
  intro: string;
  sections: LegalSection[];
}

export type LegalDocId = 'terms' | 'privacy' | 'user-policy' | 'cookies';

export const LEGAL_DOC_IDS: LegalDocId[] = ['terms', 'privacy', 'user-policy', 'cookies'];

export const LEGAL_DOCS: Record<LegalDocId, LegalDocData> = {
  terms: {
    updated: '20 November 2026',
    intro: 'These terms govern your use of Exposing, a reference social platform by NepTech Solutions. By creating an account or posting, you agree to them. The demo build runs in your browser and handles no real money.',
    sections: [
      {
        h: 'The service',
        paras: ['Exposing lets people share photos, clips and stories, react and comment, follow each other, message privately, buy and sell in the Marketplace, and promote content with Coins. Features can be switched on or off by the platform administrators; when a feature is off, its pages are unavailable.'],
      },
      {
        h: 'Eligibility and accounts',
        paras: ['You must be at least 13 years old. You are responsible for the accuracy of your account details and for activity under your account. One person, one account; impersonating others or misrepresenting affiliation is not allowed. Verified badges are granted by the platform and may not be faked.'],
      },
      {
        h: 'Your content',
        paras: ['You keep ownership of what you post. By posting, you grant Exposing a non-exclusive licence to host and display it to the audience you choose (public, or followers only). Content stays until you delete it, nothing expires automatically. You may only post material you have the right to share.'],
      },
      {
        h: 'Acceptable use',
        paras: ['The User Policy is part of these terms. Spam, harassment, hate speech, nudity, violence, scams and misinformation are prohibited. Breaking the rules can lead to content removal, warnings, suspension or permanent ban.'],
      },
      {
        h: 'Coins and payments',
        list: [
          'Coins are the platform credit used for promotions. The NPR price per Coin is set by the administrators and shown in your Wallet.',
          'To buy Coins you submit a bank-transfer or QR payment request with its reference. An admin verifies the payment before Coins are added; unverified requests stay pending or are rejected with a reason.',
          'Requesting a promotion reserves its Coin cost immediately. Cancelling a pending request, or an admin rejecting it, returns the Coins in full.',
          'Coins have no cash value outside the platform and are not refundable once spent on an approved promotion. In this demo, no real payment is processed.',
        ],
      },
      {
        h: 'Promotions',
        paras: ['Promotions are reviewed before they go live. You choose the audience (category, age range, country and city); the platform shows the promotion only to matching users and labels it as Promoted. Impression and click counts are estimates. The platform may pause or end a promotion that breaks policy, refunding unused spend where fair.'],
      },
      {
        h: 'Marketplace',
        paras: ['Listings are offers between users. Exposing is not a party to any sale, does not handle item payments, and does not guarantee items. Sellers must describe items honestly, honour the listed price, and mark items sold when they are gone. Prohibited items (weapons, drugs, stolen goods, counterfeit items, animals) may not be listed.'],
      },
      {
        h: 'Moderation and enforcement',
        paras: ['Anyone can report content. When a post receives reports from the configured number of different people, it is hidden automatically while staff review it. Staff can remove content, warn, suspend (1, 7, 30 days or permanent) or reinstate accounts. Every staff action is written to an audit log.'],
      },
      {
        h: 'Suspension and termination',
        paras: ['You can stop using Exposing at any time and delete your content. We may suspend or terminate accounts that break these terms. Sections on content licence, Coins and liability survive termination.'],
      },
      {
        h: 'Disclaimers and liability',
        paras: ['The service is provided "as is". To the extent permitted by law, Exposing and NepTech Solutions are not liable for indirect losses, lost profits, or disputes between users. Nothing in these terms limits liability that cannot legally be limited.'],
      },
      {
        h: 'Changes and governing law',
        paras: ['We may update these terms; material changes are announced in-app with a new updated date. Continued use after changes means acceptance. These terms are governed by the laws of Nepal, and disputes go to the courts of Kathmandu.'],
      },
      {
        h: 'Contact',
        paras: ['Questions about these terms: contact@exposing.online, or message the Exposing Team account in the app.'],
      },
    ],
  },
  privacy: {
    updated: '20 November 2026',
    intro: 'Exposing is a reference social platform built by NepTech Solutions. This policy explains what the app stores, why it stores it, and the control you have over it. In this demo build, everything stays on your own device.',
    sections: [
      {
        h: 'What this demo stores',
        paras: ['The demo runs entirely in your browser. There is no remote database in demo mode: your account, posts, photos, clips, reactions, comments, follows, messages, wallet history and reports are written to localStorage and IndexedDB on this device only.'],
        list: [
          'Account details you enter: name, username, email, date of birth, country, province, city and bio.',
          'Content you create: posts, reels, photos (resized to a maximum of 1280px), video clips, comments and reactions.',
          'Social graph: who you follow, who follows you, and what you save.',
          'Wallet records: Coin balance, purchase requests, payment references and promotion spend.',
          'Moderation records: reports you file and notices you receive.',
        ],
      },
      {
        h: 'What a production service would collect',
        paras: ['If Exposing is deployed as a live service, the same categories are stored on our servers instead of your device, plus basic technical logs (IP address, device type, request timestamps) needed to keep the service secure and reliable. We do not sell personal data, and we do not use your content to train advertising profiles.'],
      },
      {
        h: 'How your data is used',
        list: [
          'To show the feed: public posts are visible to every visitor; followers-only posts are visible to the author and their followers.',
          'To deliver notifications about follows, reactions, comments, messages, Coins and moderation.',
          'To process Coin purchases: an admin compares the payment reference you submit against the bank or QR record.',
          'To moderate: reports are reviewed by staff, and posts reaching the report threshold are hidden automatically pending review.',
        ],
      },
      {
        h: 'Media and device storage',
        paras: ['Photos are compressed in your browser before saving. Video clips are kept in IndexedDB so they survive reloads without filling localStorage. Clearing site data, or using Settings → Reset demo data, removes all of it permanently.'],
      },
      {
        h: 'Visibility and sharing',
        paras: ['Your profile shows your name, username, bio, location, join date and public posts to anyone. Your email, date of birth and wallet history are never shown on your public profile. Messages are visible only to the two people in the conversation.'],
      },
      {
        h: 'Retention and deletion',
        paras: ['Nothing is deleted automatically. A post stays until its author deletes it; comments, likes and reactions stay until the user who made them removes them. Deleting a post also removes its comments, reactions and saves. You can edit or delete your own content at any time from the post menu.'],
      },
      {
        h: 'Security',
        paras: ['Accounts can enable two-step verification in Settings. Staff actions are recorded in an audit log. In demo mode there is no password check, any password signs you in, so do not reuse real credentials or store real personal data in the demo.'],
      },
      {
        h: 'Children',
        paras: ['Exposing is for people aged 13 and older. Signup requires a date of birth and an explicit age confirmation. Accounts found to belong to younger children are removed.'],
      },
      {
        h: 'Your rights',
        list: [
          'Access and edit: everything you have stored is visible in the app; profile fields are editable in Settings.',
          'Delete: remove any post, comment or reaction you created; reset the whole demo from Settings.',
          'Object: report content or conduct that breaks the User Policy; moderation decisions are logged.',
        ],
      },
      {
        h: 'Changes and contact',
        paras: ['We will post material changes to this policy on this page with a new updated date. Questions go to contact@exposing.online or the Exposing Team account inside the app.'],
      },
    ],
  },
  'user-policy': {
    updated: '20 November 2026',
    intro: 'Exposing works when people share honestly and treat each other with respect. This policy sets the line between what belongs here and what does not. It applies to posts, reels, comments, reactions, profiles, messages and Marketplace listings.',
    sections: [
      {
        h: 'Be authentic',
        paras: ['Use your own identity or a clearly labelled brand or fan account. Do not impersonate another person or organisation, and do not fake a verified badge. Parody and commentary accounts are welcome when they are obvious about what they are.'],
      },
      {
        h: 'Respect other people',
        list: [
          'No harassment, bullying, threats or targeted abuse.',
          'No hate speech or dehumanising attacks based on caste, ethnicity, religion, gender, sexuality, disability or nationality.',
          'No sharing of private information about others (addresses, phone numbers, IDs) without consent.',
          'Disagree with ideas, not with people\'s right to exist.',
        ],
      },
      {
        h: 'Keep it safe',
        paras: ['No content that promotes violence, self-harm, eating disorders or dangerous acts. No sexual content involving minors, this is reported to authorities. No graphic gore posted for shock value. News and documentary context may be allowed with a warning.'],
      },
      {
        h: 'No nudity or sexual content',
        paras: ['Exposing is a general-audience platform. Nudity, pornography and sexually explicit content are not allowed, including in reels and Marketplace photos. Artistic or medical exceptions are rare and must be clearly contextualised.'],
      },
      {
        h: 'No misinformation that causes harm',
        paras: ['Do not post false information that could cause real-world harm, fake health cures, manipulated media presented as real, or false claims about elections or emergencies. Honest mistakes happen; correct them when you learn better.'],
      },
      {
        h: 'No spam or scams',
        list: [
          'No repetitive bulk posting, fake engagement, or buying/selling followers.',
          'No phishing, pyramid schemes, or "get rich quick" offers.',
          'No misleading links or fake giveaways.',
          'Marketplace listings must be real items at honest prices.',
        ],
      },
      {
        h: 'Respect intellectual property',
        paras: ['Post photos and clips you created or have permission to share. Credit creators. Do not upload pirated films, music or software. Report content that infringes your rights and we will review it.'],
      },
      {
        h: 'Marketplace conduct',
        paras: ['Describe items accurately, including defects. Honour your listed price. Meet in safe public places for handover. Never list weapons, drugs, stolen or counterfeit goods, or animals. Mark items sold promptly.'],
      },
      {
        h: 'How enforcement works',
        paras: ['Anyone can report content. When a post gets reports from the configured number of different people, it is hidden automatically while staff review. Staff can remove content, send a warning, or suspend an account for 1, 7, 30 days or permanently. Every action is logged.'],
      },
      {
        h: 'Appeals',
        paras: ['If you think a decision was wrong, contact complaints@exposing.online or message the Exposing Team with the post or account in question. A different moderator reviews appeals. We will tell you the outcome and the reason.'],
      },
    ],
  },
  cookies: {
    updated: '20 November 2026',
    intro: 'Exposing keeps you signed in and remembers your preferences using your browser\'s own storage. This page explains exactly what is stored, why, and how to clear it. The demo uses no advertising or cross-site tracking cookies.',
    sections: [
      {
        h: 'What we store',
        list: [
          'exposing-demo-v1 (localStorage): the demo database, accounts, posts, comments, reactions, follows, messages, wallet and settings.',
          'exposing-theme (localStorage): your light or dark mode choice.',
          'exposing-search-history:<user> (localStorage): your recent search terms, kept per account.',
          'exposing-media (IndexedDB): video clips you attach, stored on-device so they survive reloads.',
        ],
      },
      {
        h: 'Why we store it',
        paras: ['These are strictly necessary for the app to work: to keep you signed in, to remember your theme and language, to show your feed and saved posts, and to play back the clips you uploaded. Without them the demo would reset on every reload.'],
      },
      {
        h: 'What we do not use',
        paras: ['No third-party advertising cookies, no cross-site trackers, no analytics pixels and no fingerprinting. Sample photos and clips load from public CDNs (Unsplash, MDN, W3Schools); those requests are subject to the providers\' own policies, but Exposing sets no cookies through them.'],
      },
      {
        h: 'How long it stays',
        paras: ['Local storage persists until you clear it. Nothing is deleted automatically. Video clips stay in IndexedDB until you delete the post or reset the demo.'],
      },
      {
        h: 'Your controls',
        list: [
          'Settings → Reset demo data restores the original sample accounts, posts and wallet.',
          'Your browser\'s "clear site data" removes everything Exposing stored on this device.',
          'Private / incognito windows keep storage only for that session.',
          'You can browse the public feed without signing in; no account storage is created until you sign up.',
        ],
      },
      {
        h: 'Changes and contact',
        paras: ['If we ever add optional cookies (for example, analytics), we will ask for consent first and update this page. Questions: contact@exposing.online, or the Contact page linked below.'],
      },
    ],
  },
};
