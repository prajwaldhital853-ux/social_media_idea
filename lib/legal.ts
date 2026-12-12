/**
 * The legal documents, as data.
 *
 * This is the wording the platform boots with, not necessarily the wording a member
 * is shown: `components/LegalDoc.tsx` reads the desk copy from `/api/legal/` and paints
 * that over these sentences whenever a row has been written. So this file is what a
 * first install, an offline demo build and a browser that cannot reach the API show,
 * and what the Legal documents desk starts from.
 *
 * Prose inside `paras` and `list` may carry inline links written the markdown way,
 * `[label](/legal/privacy)`, and `components/LegalDoc.tsx` turns them into real anchors.
 * That is how a person reading section 4 of the terms reaches the privacy clause that
 * explains the thing being mentioned, instead of hunting for it in a footer.
 *
 * Every promise here is one the code keeps. The sentences that were not true of the
 * product were deleted rather than softened: no fixed suspension ladder (the console
 * takes any length), no separate appeal desk (no such queue exists), no automatic
 * deletion of a Wallet history, no payment gateway, and no way to withdraw a pending
 * coin request from the member screen.
 *
 * The phone app keeps its own copy in `native/lib/legal.ts`, and the console seeds its
 * editor from `backend/apps/adminpanel/legal_defaults.json`. None of the three trees can
 * import another, so the two mirrors are generated from this file rather than typed twice.
 */

export type LegalDocId = 'terms' | 'privacy' | 'user-policy' | 'cookies' | 'refund-policy';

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

export const LEGAL_DOC_IDS: LegalDocId[] = ['terms', 'privacy', 'user-policy', 'cookies', 'refund-policy'];

export const UPDATED = '6 December 2026';

const terms: LegalDocData = {
  updated: UPDATED,
  intro:
    'These terms are a contract between you and Exposing Pvt Ltd, the operator of Exposing. They govern the website at exposing.online, the Exposing phone app, and everything you do on either: the account you open, what you post, what you buy and sell, the Coins you spend and the promotions you run. Four further documents are part of the same contract and are linked from the sections below, so the rule that applies to a thing you are reading about is never more than one tap away: the [Privacy Policy](/legal/privacy), the [User Policy](/legal/user-policy), the [Cookie and Storage Policy](/legal/cookies) and the [Refund Policy](/legal/refund-policy).',
  sections: [
    {
      h: 'Who we are and what this service is',
      paras: [
        'Exposing is a social platform for Nepal. Members share photos and short clips, comment and react, follow each other, message privately, buy and sell in the Marketplace, and pay to put a post in front of a chosen audience with Coins.',
        'The platform is operated by Exposing Pvt Ltd and built and maintained by [NepTech Solutions](https://www.neptech.online), New Baneshwor, Kathmandu, Nepal. You can reach the team on +977 9747498297, Sunday to Friday, 9am to 6pm Nepal time, by email at [contact@exposing.online](mailto:contact@exposing.online), or from the [Contact page](/contact), which lists the right mailbox for each kind of question.',
        'The service is made of several addresses that are one product: exposing.online for members, api.exposing.online for the phone app and the site, media.exposing.online for the pictures and clips people upload, and the Android and iOS app. Installs made earlier may still reach the service through a neptech.online address; it is the same platform and the same rules. Throughout these terms, "Exposing", "the platform" and "the service" mean all of them, and "we", "us" and "the platform" mean Exposing Pvt Ltd.'
      ]
    },
    {
      h: 'Accepting these terms, and how they change',
      paras: [
        'By creating an account, posting, sending a message, listing an item, buying Coins or running a promotion, you accept these terms as they stand on the date at the top of this page. If you do not accept them, do not use the service. You may still read the public feed without an account.',
        'Sign-up asks you to confirm two things separately: that you are 13 or older, and that you agree to these terms together with the [User Policy](/legal/user-policy), the [Privacy Policy](/legal/privacy) and the [Cookie and Storage Policy](/legal/cookies). Both are required; neither is pre-ticked.',
        'We can change these terms. A material change is announced inside the app and on the site and this page gets a new "last updated" date. Continuing to use Exposing after a change means you accept it; if you do not, stop using the service and [delete your account](/settings), which is free and takes two confirmations and a code.',
        'Where these terms and another document disagree, these terms decide matters of money, accounts, liability and law. The [User Policy](/legal/user-policy) decides what content is allowed, and the [Privacy Policy](/legal/privacy) decides what happens to your personal data.'
      ]
    },
    {
      h: 'Who may use Exposing',
      paras: [
        'You must be at least 13 years old to hold an account. Signup asks for your date of birth and requires a separate confirmation that you are 13 or older. We do not check an identity document, so the rule is yours to honour: giving a false date of birth is a breach of these terms, and an account found to belong to a child under 13 is removed. If you are under 18, ask a parent or guardian to read these terms and the [User Policy](/legal/user-policy) with you before you post.',
        'Exposing is built for Nepal. The country offered at signup is Nepal, and the city you enter must be picked from the list the app shows, because the same list is what a promotion matches its audience against. Your province and the location line on your profile are free text. You are responsible for the accuracy of everything you enter, and for everything that happens under your account.',
        'One person holds one account. Do not impersonate another person or organisation, do not misrepresent who you are, and do not fake, buy or imply a verified badge. Badges are granted and withdrawn by our staff, and the reason is recorded. Parody and fan pages are welcome when it is obvious from the name and bio what they are.'
      ]
    },
    {
      h: 'Signing up, your password and your devices',
      paras: [
        'You can open an account with an email address and a password, confirming the address with a code we send, or with Google where that button is switched on. Facebook and Apple sign-in appear only when the platform enables them; the same rules apply whichever door you came through. The [Privacy Policy](/legal/privacy) explains what a sign-in through another provider actually shares with us. Sign-in is by email address, not by username.',
        'A password must be at least 10 characters, contain a letter and a digit, and use at least four different characters. We store it only as a hash computed with a deliberately slow work factor, and the last five you have used are refused so a leaked old one cannot be recycled. Nobody at Exposing can see your password. If you lose it, use the reset door: we email a code to the address on the account and nothing changes until you enter it.',
        'Three wrong passwords lock the account. The lock starts at minutes and grows with each trip inside a rolling day, and it is written against your email address and your device. A ban on a network address is a separate tool our staff use deliberately against attacks; an ordinary wrong-password trip does not ban an address. If you are locked out, wait out the time shown, or use the reset door.',
        'If a browser your account has never been used on tries to sign in, the seat is not handed out until you confirm it with a code we email you. You can switch that protection off on your own profile, and we would rather you left it on. The [Privacy Policy](/legal/privacy) describes what a sign-in records.',
        'You stay signed in until you log out or a staff member locks the account. A seat is not ended by a clock. Because of that, keeping your phone, laptop and email account secure is part of keeping your Exposing account secure. If you think somebody else has reached your account, log out from [Settings](/settings), change your password, and write to [contact@exposing.online](mailto:contact@exposing.online) the same day.',
        'One browser may hold up to three signed-in accounts in the switcher; a fourth is refused rather than quietly replacing one you use. Moving to another saved account ends the seat you came from. A saved account drops off the switcher after 90 days of not being used.'
      ]
    },
    {
      h: 'What you can do on the platform',
      paras: [
        'Signed-up members get a feed, an explore page, a profile, posting, reels, comments, reactions, follows and follow requests, private messages and group rooms, saved posts, search, the [Marketplace](/marketplace), and a [Wallet](/wallet) with Coins and promotions.',
        'A post carries up to four photos at 5 MB each, or one clip of up to 60 seconds. The ceilings in force today are published by the platform and applied by the server, which refuses a file of a kind it does not accept, a file over the ceiling, and a post carrying more media or more seconds than the rule allows; the numbers can be raised or lowered by the platform without a change to these terms. A picture is scaled down on your own device before it is sent, so the full-resolution original stays with you. A single comment or message is capped at 1,000 words.',
        'You may open a public profile or a private one. A private account is only readable by the followers you approve, which is why a follow from a stranger arrives as a request you can confirm or ignore. The controls sit in [Settings](/settings), along with what a notification is allowed to show on your lock screen.',
        'Any feature can be switched off by the platform, and the [Marketplace](/marketplace), reels, the [Wallet](/wallet), messages and promotions can each be closed independently. When a feature is closed, its pages stay readable where reading is harmless and the entry points are greyed out rather than removed, but new posts, listings, payments and campaigns in it are refused at the server. A closure is a product decision, not a change to these terms.'
      ]
    },
    {
      h: 'Your content and the licence you give us',
      paras: [
        'You keep ownership of every photo, clip, caption, comment, listing and message you create. Nothing in these terms transfers that to us.',
        'By posting, you grant Exposing a non-exclusive, royalty-free licence to host, store, transmit, display and technically handle that content for the purpose of running the service: showing your feed, keeping your own uploaded clip playable after a reload, drawing a preview card, delivering it to the app, and serving it to the audience you chose, which is everyone or only your approved followers. We do not rewrite your files on the server.',
        'The licence ends when you delete the content. A deleted post stops appearing on the site straight away. Because pictures and clips are served through a content delivery cache, a file you deleted may still open from somebody else cache for up to a day, and a copy may persist for a short while in routine database backups. Deletion from the live service is immediate; the rest is described in the [Privacy Policy](/legal/privacy).',
        'You are legally responsible for what you post and for the consequences of it, including claims from other members and from third parties. Exposing is the host; you are the author. You may only post what you have the right to post: the full rule, and how to report a copy of your own work, sit in the [User Policy](/legal/user-policy).',
        'A post carries an audience, a category, a mood and a free-text place, and it records when it was edited. Those are the fields the platform uses to build a feed and a campaign audience; what each one exposes to other members is in the [Privacy Policy](/legal/privacy).'
      ]
    },
    {
      h: 'Marketplace',
      paras: [
        'The [Marketplace](/marketplace) is a noticeboard between members. A listing is an offer made by the seller who posted it, priced in Nepali rupees. Exposing is not a party to any sale, does not take payment for an item, does not hold money in escrow, does not arrange delivery and does not guarantee that an item exists, matches its description or is worth its price.',
        'The seller must describe the item honestly including its defects, honour the price on the listing, answer questions, and mark the item sold once it is gone. The buyer should inspect before paying, agree the handover in the message thread, and meet in a safe public place. Keep the conversation inside [Messages](/messages): a thread we can read is the only record we can act on if something goes wrong.',
        'Never list weapons, ammunition, drugs or paraphernalia, alcohol where it is restricted, tobacco, prescription medicine, stolen goods, counterfeit or replica brands, animals, personal documents, financial accounts, or services that are illegal in Nepal. This list is not exhaustive; the [User Policy](/legal/user-policy) carries the whole rule, and a prohibited listing is removed.',
        'Coins play no part in a Marketplace sale. A promotion can push a listing to more people, which is a payment for reach, not a warranty of the item behind it and not a payment to us for the sale. If a seller or buyer cheats, report the listing and write to [complaints@exposing.online](mailto:complaints@exposing.online). We can remove listings, warn, suspend or close an account, and we can refuse to let a member keep selling.'
      ]
    },
    {
      h: 'Coins, the Wallet and payments',
      paras: [
        'Coins are the platform credit, and the only thing they buy is reach: a promotion for your own post or listing. The price per Coin is set on our console and shown in your [Wallet](/wallet) at the moment you buy, where the amount is also written out in rupees for you. The smallest purchase is 100 Coins, and the purchase form will not take a request above 10,000 Coins at a time. The price can change, and what the Wallet shows you when you ask is what you are charged.',
        'There is no card, wallet-provider or payment gateway on this platform. Nobody at Exposing can take a card number, and nobody here should ever ask you for one. To buy Coins you transfer the amount yourself to the bank account or QR shown in the Wallet, which is held in the name of Exposing Pvt Ltd, and then submit the bank transfer number with the date and the amount. You may attach a screenshot of the payment and, if your bank gives you one, a receipt file up to 2 MB.',
        'A staff member reads your request against the money that actually arrived before any Coin is added. Until then the request simply reads pending, and only one coin request can be open at a time. A pending request cannot be withdrawn from the Wallet screen: if you filed one by mistake, write to [info@exposing.online](mailto:info@exposing.online) with the transfer number and the desk closes it, and since nothing was ever added, nothing needs returning. Until that is done you cannot file a fresh request. If our staff refuse a request, we tell you why, and where a payment was made but refused, write to the same address with the transfer number and we will trace it.',
        'Coins have no cash value outside Exposing. They are not a deposit, not e-money, not a currency and not transferable to another account. They earn nothing, they are not insured, and they are lost if an account is closed for a breach of the [User Policy](/legal/user-policy).',
        'A refund is possible only for an approved purchase where none of the Coins from that purchase have been spent, and it covers the whole purchase or nothing. One refund can be open on an account at a time, and none can be asked while a promotion request is pending. Asking locks those Coins so they cannot fund a campaign until the desk has answered; a request we refuse closes that purchase for good. Send the request from the Wallet. We handle it within up to 3 business days, a weekend or a holiday not counting, and a refund we agree is paid to you by hand by the desk, which can take a further working day to reach your account. Every part of that rule, including what stops a refund, is written out in the [Refund Policy](/legal/refund-policy). For any of this, the mailbox is [info@exposing.online](mailto:info@exposing.online).',
        'A payment proof you attach is not kept forever: once a request has been decided, its screenshot and receipt file are cleared after the retention window the platform sets, which is 30 days today. The record of the transaction itself stays, because money needs an audit trail. What that means for your data is in the [Privacy Policy](/legal/privacy).',
        'You are responsible for your own tax treatment of anything you buy or sell through Exposing. Your [Wallet history](/wallet) shows the ledger; keep your own bank records beside it.'
      ]
    },
    {
      h: 'Promotions',
      paras: [
        'A promotion is a paid run that shows your post or listing to members who match an audience you choose: a category, an age band of 13 or above, a city inside Nepal. Every promoted card is labelled so a member can see it was paid for. Reach is an estimate drawn from our own counters, not a guarantee, and it is not a promise of engagement, followers or sales.',
        'The packages, their Coin cost, their length and their reach ceiling are shown on the promotion screen and can be added to, repriced or retired by the platform at any time. As they stand today they run from 150 Coins for 5 days up to 1,500 Coins for 30 days.',
        'A campaign you submit is pending until a moderator approves it, and a pending campaign has spent nothing: the Coins are still in your wallet. The Coins leave your balance when the campaign is approved and its clock starts. A campaign that is refused was never charged, so there is nothing to return.',
        'While a campaign is running the post or listing it promotes is frozen: you cannot edit or delete it mid-run, because the thing members were shown must stay the thing they were shown. End the campaign first.',
        'If a campaign is stopped before its end date, the part of the run that never happened is credited back pro-rata, counted from the day the campaign actually started rather than the day you ordered it. A campaign that runs to its end date refunds nothing, and a campaign with no end date credits nothing when it is stopped, because there is no honest number to give you. If our moderators remove the content behind a live campaign, the campaign is ended and its unspent part is credited back to you. That credit is Coins rather than rupees, and the whole money rule is in the [Refund Policy](/legal/refund-policy).',
        'Promoted content obeys every rule in the [User Policy](/legal/user-policy), including the advertising rules in it. A post that would be removed as ordinary content is removed as an ad. Where a campaign is closed for a reason that is ours rather than yours, write to [info@exposing.online](mailto:info@exposing.online) and we will look at the spend that never ran.',
        'You get counts: impressions, taps, profile visits and messages attributed to the campaign. You never get a list of which member saw your ad, and we do not sell or hand out such a list. How the counts are produced, and what we record about who was shown an ad, is stated plainly in the [Privacy Policy](/legal/privacy).'
      ]
    },
    {
      h: 'How you must not use the service',
      paras: [
        'Do not attack, overload or deliberately disrupt the platform, and do not probe for a weakness without telling us. If you find one, report it to [contact@exposing.online](mailto:contact@exposing.online); we would rather hear it from you than from somebody else.',
        'Do not access Exposing with a bot, scraper, crawler or automated script except a search engine we have clearly allowed, and do not build a third-party client against the private API. Requests are rate limited, and a client that ignores the limit is refused.',
        'Do not abuse the report button, fake engagement, buy or sell followers, likes, comments, views, reports or campaign numbers, run several accounts to argue with yourself, or repost other people work wholesale to farm reach.',
        'Do not post a link to something the platform has blocked; the composer refuses it, and the refusal is logged. The rules on links, words and prohibited items are set on our console and change as the platform needs them.',
        'Do not use the service for anything unlawful in Nepal, and do not use it to plan, organise or promote anything that would breach the [User Policy](/legal/user-policy).',
        'A bot check sits on the sign-up, sign-in, password reset and staff doors. It is a machine check that mostly never interrupts a real person; how it works and what it sees is in the [Cookie and Storage Policy](/legal/cookies).'
      ]
    },
    {
      h: 'Moderation, reports and enforcement',
      paras: [
        'Every post, comment, profile, message and listing carries a report control in its menu. Any member can report anything, and the report goes to a queue where a moderator reads it. One person may file one report against the same item per day, so a pile means several different people rather than one persistent one.',
        'When a post, comment or listing collects reports from enough different people it is withdrawn from view automatically while a human reads it. The number of reports that triggers this is a setting on our moderation console and can be changed at any time; the item is hidden, not deleted. A profile does not disappear on a report count: an account is only moved by a person who has read the case.',
        'A moderator can then reinstate or remove the item, put a public notice on it, warn the author, suspend the account for a period they set, from a single day up to ten years, or close the account for good. A suspension states its length and the reason, and the reason is recorded as well.',
        'A suspension also signs the account out everywhere and blocks the email address and the trusted devices behind it from signing in while it stands. The account can be reinstated, and a reinstatement is recorded too.',
        'Every staff action is written to an internal audit trail with the seat that took it, the item it touched, the reason and the time. This is how a decision can be answered with facts rather than reassurance.',
        'Where a decision affects you, we tell you in the app and, for the serious ones, by email. What may be posted in the first place is the [User Policy](/legal/user-policy).'
      ]
    },
    {
      h: 'Appeals',
      paras: [
        'If you think a decision about your content or your account was wrong, say so. Write to [complaints@exposing.online](mailto:complaints@exposing.online), send the same through the [Contact page](/contact), or message the Exposing Team account inside the app, and include the post or profile link and what you believe is mistaken.',
        'Appeals are handled by email rather than by a button: the platform has no separate appeal queue, and the mailbox above is read by the people who run the service. The audit record of the original decision, including who took it and why, is what gets reviewed.',
        'There is no fee and no limit on asking, and we will tell you the outcome and the reason. Where content comes back up, it comes back up. Repeating the same argument without a new fact will reach the same answer.'
      ]
    },
    {
      h: 'Content takedowns and intellectual property',
      paras: [
        'We expect members to post their own work, and we act when they do not. If something on Exposing is your work and you did not allow it, report it from the item menu or write to [complaints@exposing.online](mailto:complaints@exposing.online).',
        'To be actionable your notice needs: who you are and how to reach you, what you own or that you are authorised to act for the owner, the exact page or link, a statement that you believe in good faith the use is unauthorised, and a statement that what you have written is accurate. Deliberately false notices are treated as abuse of the report system.',
        'We review, and where the notice holds up the content is removed and the member is told what went and why. A member who repeatedly posts other people work loses the account. The rule on rights and credit is in the [User Policy](/legal/user-policy).'
      ]
    },
    {
      h: 'Availability, support and your side of the connection',
      paras: [
        'We aim to keep Exposing running, but the service is provided as it is and as it is available. There is no uptime promise, no service level agreement and no compensation for a maintenance window, an outage, a network fault in your area, a hosting provider incident or your own connection. Support is by email and the [Contact page](/contact), and there is no automatic reply: a person reads it.',
        'Uploads and playback depend on your data plan and on the file sizes the platform accepts, which are published and applied when you compose. A clip trimmed to fit uploads; a file refused at the door was never uploaded.',
        'Keep your app updated. An old installed build talks to the same server as everyone else and is the first thing to break when a format changes.'
      ]
    },
    {
      h: 'Ending your account',
      paras: [
        'You can stop using Exposing at any time. Deleting your account from [Settings](/settings) asks you to type the word DELETE and then to enter a code we email you. It removes your profile, your posts, your clips, your comments, your listings and your messages, and it releases your username.',
        'Deletion is not a magic eraser, and we will not pretend it is. Your Wallet history is deliberately kept after deletion, because a money ledger that can be un-made by the person it is about is worthless. Records of a moderation decision, a takedown, a ban or a report you filed are kept as well. Backups are replaced on a schedule, so a deleted account drops out of them over time rather than instantly. The exact list is in the [Privacy Policy](/legal/privacy).',
        'We may suspend or close an account for a breach of these terms or of the [User Policy](/legal/user-policy). An account closed for a breach forfeits any Coins left on it, and a closure does not undo what you already agreed to.',
        'The sections on your content licence, Coins and payments, prohibited use, moderation, disclaimers, liability, governing law and notices survive the end of your account.'
      ]
    },
    {
      h: 'Disclaimers',
      paras: [
        'The service is provided "as is" and "as available". To the fullest extent Nepali law allows, Exposing Pvt Ltd and NepTech Solutions disclaim every implied warranty about the service, including that it will be uninterrupted, error-free, secure, fit for a particular purpose, or that content on it is accurate, lawful or safe.',
        'What members write and show belongs to them. A recommendation, a listing, a health claim, a review or a promoted post is not advice or a statement from us. We are not the author of member content and we do not endorse it by hosting it. Verify anything important for yourself.',
        'Marketplace trades, private arrangements, money you send to another member and meetings you arrange are between you and them. We can act on a report, and we often do, but we cannot stand behind a stranger.'
      ]
    },
    {
      h: 'Liability',
      paras: [
        'To the extent permitted by law, Exposing Pvt Ltd and NepTech Solutions are not liable for indirect, incidental, special or consequential loss, for lost profits, lost business, lost data, lost Coins, lost reach, or for the conduct, defamation or fraud of another member.',
        'Where we are liable, our total liability for anything arising out of these terms is limited to the greater of the amount you paid us in the twelve months before the event you are complaining about and NPR 1,000.',
        'Nothing in these terms limits or excludes liability that Nepali law does not allow to be limited, including for fraud or wilful misconduct, and nothing affects rights that cannot be contracted away.'
      ]
    },
    {
      h: 'Governing law and disputes',
      paras: [
        'These terms are governed by the laws of Nepal. Any dispute arising out of them or out of your use of Exposing goes to the competent courts in Kathmandu, where the developer office that runs the platform sits.',
        'Before you start proceedings, write to us. Send the complaint to [complaints@exposing.online](mailto:complaints@exposing.online) with the account, the item and what you want, and we will answer within a reasonable time. Most problems here are a screenshot and a paragraph, and we would rather fix one than litigate one.'
      ]
    },
    {
      h: 'Notices and how to reach us',
      paras: [
        'We may reach you inside the app, on the notification bell, or by email to the address on your account. Keep that address working: it is how a verification code, a new-device notice, a password reset, a suspension notice and a Wallet decision arrive. Notification preferences are in [Settings](/settings).',
        'You reach us at [contact@exposing.online](mailto:contact@exposing.online) for anything general and for a data request, [complaints@exposing.online](mailto:complaints@exposing.online) for a report, an appeal, a takedown or a dispute, and [info@exposing.online](mailto:info@exposing.online) for Coins, refunds and Marketplace money questions. The [Contact page](/contact) puts those three in one place; it does not submit anything, it opens your mail app.',
        'Postal address: Exposing, c/o NepTech Solutions, New Baneshwor, Kathmandu, Nepal. Telephone: +977 9747498297, Sunday to Friday, 9am to 6pm Nepal time.'
      ]
    }
  ]
};

const privacy: LegalDocData = {
  updated: UPDATED,
  intro:
    'This policy says what Exposing knows about you, why we hold it, who else sees it, how long it stays and how to make us change or delete it. Exposing runs on our own server, our own storage bucket and our own backup account, so the answers here are about real systems rather than a template. Where the product has no feature, this page says so instead of promising one. The three documents alongside it are the [Terms of Service](/legal/terms), the [User Policy](/legal/user-policy) and the [Cookie and Storage Policy](/legal/cookies).',
  sections: [
    {
      h: 'Who is responsible for your data',
      paras: [
        'Exposing Pvt Ltd is the organisation that decides what personal data is collected and why. The platform is built and operated by [NepTech Solutions](https://www.neptech.online), New Baneshwor, Kathmandu, Nepal, telephone +977 9747498297, and their staff act on our instructions when they maintain it.',
        'Write to [contact@exposing.online](mailto:contact@exposing.online) for anything about this policy or to make a data request, and to [complaints@exposing.online](mailto:complaints@exposing.online) if you believe we have mishandled your data or if a decision about your account needs challenging. There is no privacy office or data protection officer to route you through; the addresses above reach the people who run the platform, and a person answers.',
        'A limited number of staff seats can read member data, each only inside the part of the console its role allows, and every write one of them makes is recorded with their seat and their reason. Section 15 says what a staff member can see.'
      ]
    },
    {
      h: 'The short version',
      list: [
        'We collect what the app genuinely needs: what you type into your profile, what you post and message, and the device and session details that keep you signed in and stop abuse.',
        'We do not sell your data, we do not rent it, there are no advertising cookies or analytics scripts on this site, and no third party runs tracking of any kind on an Exposing page.',
        'A staff member can read a reported comment or message when it is reported to us. Private messages are not otherwise browsed.',
        'Your data is stored in our own database on a server outside Nepal, with pictures and clips in a Cloudflare bucket and encrypted database dumps in a Backblaze bucket. Section 6 explains what that means.',
        'You can fix most things yourself in [Settings](/settings), and you can delete the whole account there. Deleting does not erase everything, and section 10 tells you exactly what remains.',
        'Tell us what is wrong and we will fix it: [contact@exposing.online](mailto:contact@exposing.online).'
      ]
    },
    {
      h: 'What you give us directly',
      list: [
        'Account details: your email address, a username, a display name, a password (kept only as a hash, as the [Terms of Service](/legal/terms) describe), and your date of birth, which exists to enforce the age rule.',
        'Location: the country, which is Nepal, and a city picked from our list. Province and the profile location line are free text you may leave empty. Your post may carry a place you typed yourself. We never ask your device for its location: there is no map or geolocation request anywhere in this product.',
        'Profile content: display name, bio, avatar, cover picture, website links (up to eight), and a phone number if you choose to add one. Everything here is visible to other members according to whether your account is public or private, as section 14 explains.',
        'Content: posts, captions, photos, clips, comments, reactions, follows, shares you make and to whom, saved posts, listings with their price and description, and the messages you send in threads and group rooms.',
        'Money records: coin purchase requests with the bank transfer number and date, the payment proof you attach, your Wallet ledger, and a refund request with its screenshot and reason.',
        'Choices: theme, language, whether a new comment chimes, whether the bell pushes, whether a notification card quotes what was written or only says somebody wrote, and which of the email copies you want.',
        'Anything you volunteer when you write to us, file a report or send an appeal, including through the [Contact page](/contact).'
      ]
    },
    {
      h: 'What we collect when you use the app',
      list: [
        'A device identifier we generate in your browser or in the app. It is a random string, not a hardware serial, and nothing about your screen, fonts or plugins is measured to make it. It exists so that coming back next week is recognised as the same person rather than a fresh sign-in from an unknown machine.',
        'Session records: the identifier of each sign-in token, the device it belongs to, and when it was created and last used.',
        'Your network address and a device label on the last sign-in, and for each known device the browser or app signature it announced. These are what the lockout and the new-device confirmation in section 12 are built on.',
        'A rough presence stamp, written when your own tabs check for new activity. It is used to decide whether to email you about something you can already see, and to show the small online count inside a group room. It is not a precise location and it is not shown on your profile card.',
        'Message status: whether a message was delivered and whether it was read, per participant in a group room, and the fact that you were typing in a thread while it was happening. A typing signal is temporary and is not stored as a record.',
        'Search terms you type, kept for that account so the search page can offer your recent queries back.',
        'Crash and error reports through Sentry, described in section 12.',
        'Server request logs: every failed request and every request that took more than three seconds is written with its method, its path and its status, and each request carries an internal reference so an incident can be traced without opening your account.'
      ]
    },
    {
      h: 'Why we hold each thing, and on what basis',
      list: [
        'To perform our contract with you (the [Terms of Service](/legal/terms)): your account details, your content, your Wallet and promotion records, your sessions. Without them there is no service to give you.',
        'For our legitimate interest in keeping the platform safe and working: the device identifier, network address records, lockout counters, trusted devices, the moderation queue, crash reports, request logs, rate limits and the staff audit trail.',
        'Because you consented: your avatar, bio, phone number and everything you choose to post, the extras on your profile, the language, theme and sound preferences, push notifications, and any email beyond the ones the service needs to send you. Consent is freely given and you can withdraw it, and withdrawing it does not undo what happened while it stood.',
        'To satisfy a legal obligation, or to defend or pursue a legal claim: transaction records, takedown notices and what we did about them, and anything we are asked to preserve in connection with a genuine complaint.'
      ]
    },
    {
      h: 'Where your data is stored, and what leaving Nepal means',
      paras: [
        'The live database, the application and the media sit outside Nepal. Our server is a virtual machine whose hosting range is registered in Singapore. Uploaded pictures and clips live in a Cloudflare R2 object storage bucket and are served from media.exposing.online through Cloudflare. Encrypted database backups go to a Backblaze B2 bucket in a United States region.',
        'That means your personal data is processed in other countries whose laws are not identical to Nepal. We accept that responsibility with the controls in section 12: transport encryption on every hop, bucket credentials held by the service and by nobody reading over your profile, and vendors whose commercial terms make them process our data for us rather than for themselves.',
        'A dump of the database is written every night, encrypted with AES-256 before it leaves the machine, and a full base backup is written weekly. Both are copied off-site. Point-in-time recovery is possible because the transaction log is shipped alongside them. There is no alerting on a failed backup yet, which we would rather say than imply.',
        'If your phone reaches the platform through an older deployment that still answers, the same data and the same rules apply. Those deployments are ours, not a third party.'
      ]
    },
    {
      h: 'The companies that touch your data, and what each one sees',
      list: [
        'Cloudflare: serves the picture and clip files from our bucket, resolves the domain, and runs the bot check on the sign-in doors. The bot check receives your network address and the token, and nothing about the rest of your account. Cloudflare sees file requests, including a network address, the way every content delivery network does.',
        'The hosting provider of our server: runs the machine. It has physical and administrative reach over the disk but no application credentials, and we do not give it your data.',
        'Backblaze: stores the encrypted dumps and the transaction log segments. It can see the size and shape of an object, not its contents.',
        'Resend: delivers our transactional email. It receives the address you signed up with, the subject and the body of that one letter, which is why no password, token or payment credential is ever written into a letter.',
        'Sentry: receives crash reports as filtered in section 12.',
        'Expo, and through it the push network your handset uses: carries notifications to a phone. The payload holds the title and up to three hundred characters of body text, which can include the words of a message unless you switch previews off in [Settings](/settings), plus the delivery token for your device. Our server never holds a Firebase or Apple push credential: those live with the build service that packages the app.',
        'Google, only where you use the Google sign-in button: section 8 says exactly what passes.',
        'Nobody else. We do not sell, rent, trade or disclose member data to advertisers, data brokers, analytics resellers or partners for their own purposes, and we do not let any third party run tracking of any kind on an Exposing page or inside the app.'
      ]
    },
    {
      h: 'Signing in with Google',
      paras: [
        'When you use the Google button, the sign-in sheet is loaded from Google onto the page, and Google hands us an identity token. We check its signature against Google own public keys and read from it the account reference, the email address and the name, which we use to find or create your Exposing account.',
        'We do not ask Google for anything else, we never receive your Google password, and we do not use the connection to send anything to Google about what you did afterwards. The one piece of hand-off data the page holds is a short prefill so the form can arrive filled in, and it is thrown away as soon as it has been read.',
        'The provider receives the fact that you signed in to Exposing, under its own privacy policy, which is not ours to speak for. Facebook and Apple sign-in, when the platform enables them, work the same narrow way.'
      ]
    },
    {
      h: 'How we protect it',
      list: [
        'HTTPS everywhere: the site, the app, the API, the media host and the staff console, with the strict transport policy switched on so a browser will not fall back to plain HTTP. Nothing sensitive is ever carried in a link.',
        'Passwords are stored only as a hash computed with a slow, deliberately expensive work factor, and the last five are refused so an old leaked password cannot be recycled. Nobody at Exposing can read yours.',
        'The cookies that hold your sign-in are marked HttpOnly so a script on a page cannot read them, SameSite=Lax to blunt cross-site requests, and Secure so they only travel over an encrypted connection. The list, and the two the page is allowed to read on purpose, are in the [Cookie and Storage Policy](/legal/cookies).',
        'A sign-in from a device your account has never used is held until you confirm it with an emailed code, and every sign-in from an unknown browser is emailed to you whether it succeeded or failed, so a guess that did not work still tells you somebody tried.',
        'Three wrong passwords lock the account on a growing ladder, written against the email address and the device. A network-address ban is a separate tool, applied by staff against attacks rather than as a side effect of a mistyped password.',
        'Staff access is role-based across a defined permission list, a moderator cannot reach the money ledger, and every console write lands in an audit trail with the seat and the reason behind it.',
        'Uploads are checked for type and size and are stored in an object bucket rather than on the application machine, so a hostile file has less reach than it used to.',
        'Backups are encrypted before they leave the server and are stored off the machine they protect.',
        'No system is unbreakable. If we are involved in a breach that puts your data at real risk, we will tell you and the relevant authority what we know, without waiting for somebody to ask twice.'
      ]
    },
    {
      h: 'What Sentry receives, and what never leaves your device',
      paras: [
        'When something breaks, a crash report is filed so a person can fix it. It carries the failing page or endpoint, the stack trace, the browser or app version and a coarse reference to the account so two reports can be seen as the same fault.',
        'Before a report is sent, the fields that could embarrass you are stripped: anything named as a password, code, token, secret, session, email or phone; the whole query string and the fragment of a URL, so a reset code sitting in an address bar cannot be filed; the cookies and the request headers; and the name, email and username attached to the event. Tracing and session replay are switched off, so no recording of your screen is ever made.',
        'If a deployment has no error-reporting key configured, none of this exists at all: nothing is collected and nothing is sent. It is a diagnostic pipe for us, not a data source.'
      ]
    },
    {
      h: 'How long we keep each thing',
      list: [
        'Your account, profile and content: while your account is open. Deleting from [Settings](/settings) removes them from the live service.',
        'A sign-in seat: it is not ended by a clock, and the token that rolls it forward expires 400 days after it was issued. Signing out removes the cookies from your browser; if you want a seat destroyed on the server as well, change your password, which revokes the sign-in tokens, or ask us.',
        'Comments, messages, listings and reactions: until you delete or retract them, or until the thing they sit on is deleted.',
        'A deleted post: gone from the site at once. Because media is cached for a day, and because backups are replaced on their own schedule, the file itself can remain reachable from a cache or resurface from a dump for a short period before it disappears.',
        'A payment proof you attached to a coin request: cleared automatically once the request has been decided and is older than the retention window, which is 30 days today. An open refund keeps its proof until it is finished.',
        'Expired sign-in rows and spent email codes: pruned on an hourly clock.',
        'Wallet history: kept after your account is deleted, on purpose, as section 13 of the [Terms of Service](/legal/terms) states.',
        'Moderation decisions, takedown notices, bans and appeals: kept while they have a job to do, which includes answering a dispute and honouring a legal obligation, and reduced afterwards.',
        'Crash reports: kept by Sentry on its own schedule, and they contain none of your words.',
        'A letter that has not yet been delivered is held in an outbox row with its recipient address and subject until the mail provider accepts it.'
      ]
    },
    {
      h: 'What a staff member can see, and what they must not do with it',
      paras: [
        'A seat with the people permission can read a member directory carrying the email address, the date of birth, the country, the city, the coin balance and the suspension state. That is how a report or a refund gets investigated, and it is a deliberate exposure rather than an accident.',
        'A seat with the exports permission can pull a spreadsheet of members, reports, coin requests, the coin ledger or promotions, capped at fifty thousand rows. We keep that permission on as few people as the work needs, and a person who wants an export of their own data can simply ask us for it.',
        'Every staff read that changes something, and every export, is written to the audit log with the seat and the time. A member who believes a staff member overreached should write to [complaints@exposing.online](mailto:complaints@exposing.online).',
        'The staff console is a separate site behind its own sign-in with two-factor codes and its own session cookie. It is not reachable from a member page.'
      ]
    },
    {
      h: 'What other members see about you',
      list: [
        'A public profile is readable by anybody, including people who have no account: display name, username, avatar, cover, bio, your links, your city or location line if you filled one, and your content. The date of birth you entered at signup is not shown on the profile card.',
        'A private profile is reduced to the bare frame for anybody who is not an approved follower: name, username, picture, the fact that it is private, and the counts. The posts behind it are not readable.',
        'Your activity in a thread: read receipts and delivered marks are visible to the people in that conversation, and a group room shows how many of its members are online right now.',
        'A promoted post shows your name and picture to the audience you chose, labelled as promoted. Other members see that you paid for the run. They do not see what you paid.',
        'Your username appears in the share sheet of somebody you have recently shared a post with, because that list is built from real shares rather than from a tracker.'
      ]
    },
    {
      h: 'Messages, reports and what staff may read',
      paras: [
        'Private messages and group room messages are between their participants. They are not public, they are not shown to an advertiser, and they are not read as a matter of routine.',
        'They become readable by our staff in one situation: when somebody reports them. A report brings the conversation to the moderation queue so a human can decide what to do, and the read is recorded, as section 15 describes.',
        'Message content rides through the push pipeline as a preview unless you switch previews off, which section 7 states. If your handset is shared or borrowed, that switch matters more than any other setting on this page.',
        'If you report something, the person you reported is told that a report exists and what was decided, and may be able to work out who sent it from the context. That is how a fair appeal process works, and it is worth knowing before you file one.'
      ]
    },
    {
      h: 'Promotions and what is recorded about advertising',
      paras: [
        'We are honest about this because most policies are not. When a promoted card is served to a member, we record that the campaign reached that member on that day, and whether the member tapped it, opened the profile or sent a message afterwards. Those rows exist so that a campaign can be counted against its own budget and so that two reloads do not read as two people.',
        'They are used for counting. They are never sold, never shared with another advertiser, never handed to a third party as an advertising list, and never shown to the person who bought the campaign as names. A buyer sees totals.',
        'There is no advertising on Exposing from anybody but a member promoting their own post, so no external ad network ever reads your data here. The full contract for a campaign is in the [Terms of Service](/legal/terms).'
      ]
    },
    {
      h: 'Your rights and how to use them',
      list: [
        'Know what we hold about you. Ask, and we will produce the account, profile, content, Wallet and session records we hold, in a readable form.',
        'Correct it. Most of this you can change yourself from [Settings](/settings) and your profile page; write to us for anything the app will not let you edit.',
        'Delete it. [Settings](/settings) deletes the account, with the honest exceptions in section 10. Ask us to remove one particular thing and we will, where there is no legal reason to keep it.',
        'Object. Where we rely on legitimate interest, you can ask us to stop processing for that reason and we will assess it and answer.',
        'Withdraw consent at any time, without affecting what already happened while it stood: turn off the bell, turn off email copies, or delete the account.',
        'Move it. Ask and we will give you your data in a portable form. There is no download button in the app today: a person builds the extract by hand, which is slower than a switch but real.',
        'Complain. Tell us first at [complaints@exposing.online](mailto:complaints@exposing.online), and if you are not satisfied, take it to the authority that has jurisdiction over you.',
        'To exercise any of these, write from the email address on your account to [contact@exposing.online](mailto:contact@exposing.online), or use the [Contact page](/contact) and tell us how to reach you. We will confirm it is you, usually with a code to that address, and answer within 30 days. There is no charge.'
      ]
    },
    {
      h: 'Children',
      paras: [
        'Exposing is not for children under 13, and signup asks for a date of birth and a separate confirmation for that reason. We do not verify a document, so an account held by a younger child is a breach of the [Terms of Service](/legal/terms), and when we learn of one we remove the account and its content.',
        'We do not advertise to anybody on the platform, we show no third-party adverts, we run no advertising profile of anyone, and we place no advertising identifier in the app. That removes most of the machinery a child-directed service normally has to build. A guardian who believes a child is on Exposing should write to [contact@exposing.online](mailto:contact@exposing.online).'
      ]
    },
    {
      h: 'Email and notifications',
      paras: [
        'You get the letters the service needs to send: a verification code, a new-device notice, a password reset, a warning, a suspension, a Wallet decision and an appeal answer. Those are not marketing, and they cannot be switched off while you hold an account. What the switches in [Settings](/settings) control is the copy you also get in the bell and in your inbox, and whether a notification card shows what was written.',
        'A promotional letter about Exposing itself would only arrive where you asked for it. Nothing on this platform follows you across other websites to decide what to email you, and there is no consent banner because there is nothing optional to consent to.',
        'Every letter we send names a mailbox a person reads. There is no automatic reply to your email, and we would rather answer late than answer falsely.'
      ]
    },
    {
      h: 'Changes to this policy',
      paras: [
        'We can update this policy. The date at the top changes, and a material change in what we collect, why, or who we share with is announced inside the app as well as here, so that a person who reads only their own feed still hears about it.',
        'Using Exposing after a change means you accept the policy as updated. If you would rather not, the account can be closed from [Settings](/settings) at any time.'
      ]
    },
    {
      h: 'Contact',
      paras: [
        'Privacy questions and data requests: [contact@exposing.online](mailto:contact@exposing.online). Complaints, appeals and reports about how we handled something: [complaints@exposing.online](mailto:complaints@exposing.online). Coins, refunds and Marketplace money: [info@exposing.online](mailto:info@exposing.online). The developer notice address is info@neptech.online.',
        'By post: [NepTech Solutions](https://www.facebook.com/profile.php?id=61589607377897), New Baneshwor, Kathmandu, Nepal. By telephone: +977 9747498297, Sunday to Friday, 9am to 6pm Nepal time. On the web: the [Contact page](/contact).'
      ]
    }
  ]
};

const userPolicy: LegalDocData = {
  updated: UPDATED,
  intro:
    'This is the rulebook for what may be posted, said, shown and sold on Exposing. It covers captions, comments, reels, photos, your profile, your messages, your listings and your paid promotions. It is part of the [Terms of Service](/legal/terms), so breaking it carries the consequences written there, and it is enforced by people rather than only by software. When this page says a thing is not allowed, the last three sections say how we find out and what happens next.',
  sections: [
    {
      h: 'The one sentence version',
      paras: [
        'Post your own work, be plain about who you are, leave people alone, do not sell nonsense or dangerous things, and do not use the platform to hurt anybody. Nearly every removal here comes from ignoring one of those five.'
      ]
    },
    {
      h: 'Be who you say you are',
      list: [
        'Use your own identity, or a brand or fan account that is plainly labelled as one. A page about somebody else must say it is not them.',
        'Do not impersonate a person, a business or an institution, and do not take a name or an picture arranged to look like theirs.',
        'Do not fake, buy or imply a verified badge. Badges are given and taken by staff, and pretending to hold one ends an account.',
        'One account per person. Do not run a second account to evade a decision, to argue with yourself, or to inflate a number, and never sell, buy or hand over an account.',
        'You must be at least 13. Signup asks for your date of birth and asks you to confirm the age separately. A false answer is a breach whatever else you post, and the account is removed.'
      ]
    },
    {
      h: 'Respect other people',
      list: [
        'No harassment, bullying, threats, stalking, targeted abuse or organised pile-ons. Encouraging others to do any of it is the same act.',
        'No hate speech or dehumanising attack on people for who they are, including caste, ethnicity, religion, gender, sexuality, disability, nationality or migration status.',
        'No private information about another person without their consent: an address, a phone number, an identity document, a medical detail, an unfinished conversation, an image taken privately.',
        'No sexual objectification of a person who did not consent, and no threat to expose somebody else private material. The first is harassment; the second we treat as the most serious thing on this page.',
        'Argue with the idea, never with the right of the person holding it to exist. A comment that a neutral reader would call an attempt to humiliate rather than to disagree is a report away from removal.'
      ]
    },
    {
      h: 'Keep people safe',
      list: [
        'No content that promotes, instructs, encourages or glorifies violence, self-harm, suicide, eating disorders or dangerous acts.',
        'No graphic gore or cruelty posted for shock, and no animal abuse.',
        'No sexual content involving anyone under 18, in any form, including drawn or generated. This is not a moderation judgement call: it is reported to the authorities and the account is closed for good.',
        'No organising, recruiting or financing of violence, extremism or criminal activity.',
        'News, documentary and educational material about a hard subject can stay where it is clearly framed as that and does not instruct or glorify. A caption alone is not always enough to show that; a warning line in the text helps a reviewer decide.'
      ]
    },
    {
      h: 'Nudity and sexual content',
      paras: [
        'Exposing is a general-audience platform that children and grandparents both use, so nudity, pornography and sexually explicit content are not allowed anywhere on it: not in a post, not in a reel, not in a comment, not in a profile picture or cover, and not in a [Marketplace](/marketplace) photo.',
        'This includes content that sits one step away from the line, sexually suggestive material offered as though it were ordinary, and links or solicitation directing people somewhere else to find it.',
        'Exceptions exist and are rare: artwork, classical sculpture, health and birth-related education, and a photograph with a clear documentary purpose may be allowed, and only where the context is stated in the post. If a reviewer cannot tell why it is there, it comes down. An artistic or medical claim is not a shield for pornography.',
        'Sextortion, blackmail and the distribution of private intimate material are handled as emergencies. Report the item, report the account, and write to [complaints@exposing.online](mailto:complaints@exposing.online) the same day; we can remove the material, close the account and preserve what is needed for you to take it further.'
      ]
    },
    {
      h: 'Misinformation that causes harm',
      list: [
        'No fake cures, no medical advice that can kill, no dangerous home remedy, and no treatment promised to a sick person.',
        'No false claims about an election, a public emergency, a disaster, a curfew, a bank or a government office, and no invented official notice.',
        'No manipulated audio, video or picture presented as real evidence of something that did not happen. Satire and obvious effects are fine.',
        'No guaranteed-return investment, no scheme, and no "get rich quick" offer dressed as an experience.',
        'An honest mistake is not an offence. When you learn better, correct it; an edit or a follow-up comment is what we ask for first.'
      ]
    },
    {
      h: 'Rights, credit and other people work',
      list: [
        'Post what you made, or what you are permitted to share. Owning a phone does not make you the author of the picture on it.',
        'Credit the creator in the caption and keep the credit where you repost. A name buried somewhere else is not credit.',
        'No pirated films, series, music, courses, software, e-books, leaked paid material, or screen recordings from another platform passed off as your own.',
        'No using somebody else photograph as your own profile picture.',
        'If your work appears here without your permission, tell us what you own, where it appears, and that the use is unauthorised. The exact notice we need is in the [Terms of Service](/legal/terms).'
      ]
    },
    {
      h: 'Comments, messages and follows',
      list: [
        'Comments obey every rule on this page. A comment of up to 1,000 words is still a comment, not permission to paste an article.',
        'No spam: no repeated identical text, no copy-paste advertising, no engagement farming, no chain built to push a number up.',
        'A private message is between two people who chose to be reachable. Do not send a stranger anything from the sections above, and do not reach a person who blocked you from another account.',
        'A group room is run by the people in it. Whoever invites others answers for what the room is used to spread.',
        'Blocking and reporting are yours to use, and using them is never itself a breach. Working around a block is.',
        'Threats, extortion, sexual pressure and the distribution of private material inside messages are treated exactly as seriously as on the feed. A message thread is the evidence a moderator reads, which is the other reason to keep the arrangement inside the app.'
      ]
    },
    {
      h: 'Marketplace conduct',
      list: [
        'Describe the item as it actually is, including defects, wear and missing parts, and say whether it is genuine. Photograph the thing you are selling rather than a stock picture of that model.',
        'Honour the listed price and honour the listing. If it is gone, mark it sold.',
        'Never listed: weapons and ammunition, drugs and paraphernalia, prescription medicine, tobacco and vape where restricted, stolen goods, counterfeit or replica brands, animals, personal documents, accounts, and services that are illegal.',
        'Never done: bait pricing where the price is not the price, a listing that exists only to collect messages, and pushing payment or contact to a channel nobody can trace.',
        'Settle money between yourselves, safely. Exposing does not hold your payment, and the [Terms of Service](/legal/terms) say plainly that a sale is between buyer and seller.',
        'Meet in a public place, in daylight if you can, and do not hand card details to a stranger.'
      ]
    },
    {
      h: 'Rules for paid promotion',
      list: [
        'A promoted post has to satisfy every rule above. Paying is not buying a pass: the campaign is reviewed and the content judged as though it were organic.',
        'No claim you cannot support, no guaranteed outcome, no fake scarcity, and no "only today" that runs every day.',
        'No health, finance or investment promise dressed as a personal experience, and no miracle product.',
        'No advertising of anything from the prohibited [Marketplace](/marketplace) list, no gambling draw and no lending offer.',
        'Promote your own content, not another person work and not somebody else identity.',
        'The label that says a card is promoted must stay readable. The Coin cost, the freeze while a run is open and what is credited back if it stops are all in the [Terms of Service](/legal/terms).'
      ]
    },
    {
      h: 'Platform integrity',
      list: [
        'No bots, scraping, automated posting, bulk account creation or scripted messaging, and no private API abuse. The technical list is in the [Terms of Service](/legal/terms).',
        'No buying, selling or trading followers, likes, comments, views, reports or campaign numbers.',
        'No abuse of the report button as a weapon against somebody you dislike, and no filing a takedown notice you know to be false.',
        'No exploiting a fault for advantage and no publishing one as a boast. Tell us at [contact@exposing.online](mailto:contact@exposing.online) instead.',
        'No evading a suspension, a warning or a content removal, including by making a fresh account, and no helping somebody else do it.'
      ]
    },
    {
      h: 'How enforcement actually works',
      paras: [
        'Any member can report any post, comment, profile, message or listing from the menu on it. Reports go to a queue where a moderator reads them, and one person counts once per item per day, so volume means several people rather than one persistent one.',
        'When a post, comment or listing collects reports from enough different people it is withdrawn from view automatically while it waits for a human. That number is a setting on our moderation console and can change without notice, and the item is hidden rather than deleted. A profile is never pulled by a report count alone: an account is only moved by a person who has read the case.',
        'A moderator can reinstate or remove the content, put a notice on it, warn the account, suspend it for a length they set from one day up to ten years, or close it for good. The choice depends on what was posted, how serious it was and whether it had happened before.',
        'Every action is recorded with the seat that took it and the reason, and a suspension also signs the account out everywhere and blocks its email address and devices for as long as it stands.',
        'Some things skip the ladder entirely: any sexual content involving a child, extortion, threats and organised fraud end the account, and where the law requires it they are reported.'
      ]
    },
    {
      h: 'Your controls',
      list: [
        'Make your account private so followers must be approved, and confirm or ignore a request.',
        'Block a person so they cannot reach you, and report them while you are there.',
        'Delete or edit your own content, retract a message, and mark a listing sold.',
        'Turn the bell and the email copies on or off in [Settings](/settings), including whether a notification card quotes what was written or only says somebody wrote.',
        'Switch the comment chime off in [Settings](/settings) if the sound is not wanted.',
        'Change your password, and keep the new-device confirmation switched on.',
        'Delete the whole account, with a typed confirmation and a code to your email as the last step.'
      ]
    },
    {
      h: 'Appeals and complaints',
      paras: [
        'A decision you disagree with can be challenged. Write to [complaints@exposing.online](mailto:complaints@exposing.online), use the [Contact page](/contact), or message the Exposing Team inside the app, and give the link to the post or the account and what you think is wrong.',
        'Be straight about how this works: there is no appeal button and no separate appeal desk. The complaint mailbox is read by the people who run the platform, and the audit record of the decision, including who took it and why, is what gets reviewed. You will get the outcome and the reason.',
        'Say what new fact would change the picture. That is what makes a second answer different from the first.'
      ]
    },
    {
      h: 'Changes to this policy',
      paras: [
        'The platform sets these rules and can update them as it grows, as the law changes and as new kinds of abuse appear. The date at the top of this page is the version in force today, and a material change is announced inside the app.',
        'The rest of the contract is in the [Terms of Service](/legal/terms), what happens to your information is in the [Privacy Policy](/legal/privacy), and what the app stores on your device is in the [Cookie and Storage Policy](/legal/cookies).'
      ]
    }
  ]
};

const cookies: LegalDocData = {
  updated: UPDATED,
  intro:
    'Exposing runs no advertising and does not track you across other websites, so this is a short list of honest things: the cookies that keep you signed in, the small entries the site leaves in your browser, and the storage the phone app keeps on your handset. Everything on this page is strictly necessary for the product to work, which is why there is no consent banner. The wider rules about your information are in the [Privacy Policy](/legal/privacy) and the account rules in the [Terms of Service](/legal/terms).',
  sections: [
    {
      h: 'How sign-in works here, and why that decides this page',
      paras: [
        'When you sign in, the server hands your browser a short-lived access cookie and a long-lived refresh cookie, and your browser uses them on later requests so we know who is asking. That is the only reason an Exposing cookie exists: recognition, not profiling.',
        'A staff member locking an account, or you changing your password, takes effect on the next request regardless of what is still sitting in your browser, because the server reads the account itself every time. Signing out removes the cookies from this browser; section 8 says what else you have to do to make a seat worthless to somebody holding it.'
      ]
    },
    {
      h: 'The cookies the website sets',
      list: [
        'exposing_access. The current sign-in token. HttpOnly, so no script on a page can read it, SameSite=Lax, Secure, scoped to the site, and it lasts six hours before your browser quietly trades a fresh one. Strictly necessary.',
        'exposing_refresh. The seat itself. HttpOnly, and sent only to the sign-in paths rather than the whole site, which limits where it can be echoed. It is re-issued whenever it is used, and that is what keeps you signed in until you log out. Strictly necessary.',
        'exposing_csrf. Deliberately readable, because the page has to echo it back in a header so a request built by some other website cannot act as you. Strictly necessary.',
        'exposing_device. Also readable on purpose. It mirrors the device identifier described in the [Privacy Policy](/legal/privacy) so a returning browser is recognised even when the local copy of it has been evicted by the browser. Strictly necessary.',
        'exposing_roster. HttpOnly and scoped to the sign-in paths. It holds a hashed reference, not a sign-in secret, that lets the account switcher know which saved accounts belong to this browser. Strictly necessary.',
        'Cloudflare cookies, including the ones the bot check on the sign-up, sign-in and reset doors needs. Cloudflare sets and reads those itself. We do not control them and we cannot read them, and the reason they appear is section 6.'
      ]
    },
    {
      h: 'What the website keeps in your browser storage',
      paras: [
        'Alongside cookies, Exposing leaves a handful of small entries in your browser own storage. None of them holds a password or a message, and none of them is a tracker.',
        'In local storage, which survives until you clear it: exposing-device, the device identifier; exposing-theme, light or dark, read before the page paints so it does not flicker; exposing-lang, English or Nepali; exposing-sound, whether a new comment chimes; exposing-welcomed, the flag that you have already seen the first-visit card; exposing-shared-with, the handful of handles you last shared a post to, which is what fills the share sheet; and exposing-search-history, your recent searches, kept under a key tied to your account and capped at the last twenty entries.',
        'In session storage, which the browser throws away when the tab closes: exposing-trail, the short list of pages you came through so that Back returns you to the feed where you were rather than the top of the site; a brief hand-off entry used once when you arrive from Google sign-in; and two flags recording whether this session has already been asked about notifications and whether you muted them.',
        'In IndexedDB, on the offline demo build of this codebase only: exposing-media holds the sample clips, and exposing-demo-v1 holds a whole copy of the demo database. The live site does not read or write either one, so on exposing.online clearing your site data does not delete a second copy of anything.'
      ]
    },
    {
      h: 'The service worker and notifications',
      paras: [
        'The site registers one service worker so that push notifications can be shown when the tab is closed. It has no request handler and no cache of its own: it never sits between the site and its files, so it observes nothing you load.',
        'If you allow notifications, your browser creates a push subscription whose delivery address is handed to us and stored against your account, as the [Privacy Policy](/legal/privacy) describes. That address is a delivery handle, not a cookie and not a profile.',
        'The bell is on by default and asks you once on first launch. You can turn it off in [Settings](/settings), and you can revoke it entirely in your browser site settings, which we cannot undo for you. On iPhone and iPad, web push only works from a Home Screen install and the operating system renews the subscription on its own schedule; the system silent switch controls whether a delivered notification makes a sound, and that is an iOS limit rather than a setting we can offer.'
      ]
    },
    {
      h: 'What the phone app stores on your device',
      paras: [
        'The Android and iOS app keeps its own small set of values in the private storage area the operating system gives it: the sign-in and refresh tokens, the CSRF value, the device identifier, your language and theme, the flags for whether you have been asked about notifications, and the push token for your handset.',
        'Those live inside the app sandbox and are not readable by other apps. Because a phone has no browser cookie jar, the app holds the tokens itself rather than in an HttpOnly cookie, which is the one place where the app is a little weaker than the website: logging out clears them from the app, but if you lend an unlocked handset to somebody, the app is already open. Sign out when you hand it over.',
        'On Android, delivery runs through the Expo push service, as the [Privacy Policy](/legal/privacy) explains; on iPhone it runs through Apple push services. The app makes no third-party tracking request and carries no advertising identifier.'
      ]
    },
    {
      h: 'Why the bot check is there, and what happens when it cannot answer',
      paras: [
        'Cloudflare Turnstile runs on the sign-up, sign-in, password reset and staff console doors. It exists because those are the doors automated attacks try, and it is a machine check that mostly never interrupts a real person.',
        'The page will not submit before the check has answered, and if it cannot answer you will see the form refuse rather than a server error. The usual causes are an extension blocking the request, or a network that cannot reach Cloudflare.',
        'If the verification service itself is unreachable, we let the attempt through rather than locking everybody out during somebody else incident. We tell you that because it is true, and because the other defences described in the [Privacy Policy](/legal/privacy) are the ones that actually hold an attacker.',
        'The check is given your network address and the token. It is not given your password, your messages or your account contents, and we do not read a browsing profile out of it. Its whole job is whether a human is likely present.'
      ]
    },
    {
      h: 'What we do not do',
      list: [
        'No advertising cookies, no ad network, no retargeting, no cross-site identifier, and no advertising identifier in the app.',
        'No analytics script, no tag manager, no third-party pixel, no session recording, no fingerprinting, and no heatmap tool. There is nothing to opt out of because none of it is here.',
        'No social widget that plants a cookie merely because a page loaded. Sharing is a link or the operating system own sheet.',
        'No cookie wall, no "accept all" nudge, and no banner to fatigue you into clicking, because nothing here is optional. If an optional cookie is ever introduced, this page is rewritten and a real consent choice is offered before it is set.',
        'One thing worth naming: the sample accounts and posts that come with a new installation load some of their pictures and clips from public image CDNs, so opening that seed content makes a request to the provider behind it. Your own uploads are served from media.exposing.online and never go to those hosts.'
      ]
    },
    {
      h: 'Your choices',
      list: [
        'Signing out removes the access, refresh and CSRF cookies from this browser at once.',
        'Changing your password destroys the sign-in tokens held against your account, which is the answer when a device is not yours any more. Use [Settings](/settings).',
        'Deleting your account removes your data from the live service, with the honest exceptions listed in the [Privacy Policy](/legal/privacy).',
        'Your browser "clear site data" for exposing.online removes every local entry named in section 3, including your theme, language, sound choice and search history.',
        'Blocking or deleting the cookies breaks sign-in. That is the trade: every one of them is necessary.',
        'A private or incognito window keeps everything only for that session.',
        'The phone app: sign out to clear its stored tokens, or uninstall to clear everything it holds.'
      ]
    },
    {
      h: 'Do Not Track, GPC and similar signals',
      paras: [
        'A browser can announce that you do not want to be tracked. Exposing has nothing to honour that signal against, because there is no tracking here to opt out of, so those settings produce no change in behaviour and no banner.'
      ]
    },
    {
      h: 'Questions and changes',
      paras: [
        'This page lists every place Exposing puts something on your device and takes something off it. If you find a cookie or a storage entry we have not named here, tell us at [contact@exposing.online](mailto:contact@exposing.online) and we will fix the page or the product, whichever is wrong.',
        'The account rules are in the [Terms of Service](/legal/terms), what we collect and why is in the [Privacy Policy](/legal/privacy), and what may be posted is in the [User Policy](/legal/user-policy). You can reach a person through the [Contact page](/contact).'
      ]
    }
  ]
};

const refund: LegalDocData = {
  updated: UPDATED,
  intro:
    'This page is the whole rule about money coming back. It covers the only two things a member pays for on Exposing: Coins, which are bought with rupees by bank transfer, and the reach those Coins spend on a promotion. It is part of the contract in the [Terms of Service](/legal/terms), and it says which of the two kinds of "refund" you are reading about, because a rupee refund and a Coin credit are different things. In one line: an approved purchase can come back in rupees in full while none of its Coins have been spent, a campaign that never ran comes back as Coins, and money paid for anything else stays paid.',
  sections: [
    {
      h: 'What a Coin is, and what is not on this page',
      paras: [
        'Coins are a credit on your account inside Exposing and nothing else. The only thing they can buy is a promotion: a paid run that shows your own post or listing to the members you choose. A Coin is not money, not e-money, not a deposit and not a currency. It has no cash value outside the platform, it cannot be sent to another member, and it cannot be turned back into rupees except through the rule in section 4.',
        'A Marketplace sale is not a payment to Exposing. Nothing in the [Marketplace](/marketplace) is bought with Coins, we never hold a buyer money, we are not a party to any sale, we do not arrange delivery and we do not guarantee an item. So there is no marketplace refund for us to give: if a deal with another member goes wrong, the doors are the report on the listing and [complaints@exposing.online](mailto:complaints@exposing.online), and what we can do about it is set out in the [Terms of Service](/legal/terms).',
        'Nobody at Exposing can take a card number, and nobody here should ever ask you for one. If somebody claims to be staff and asks for card details, an OTP, or a payment to a different account, that is a fraud, not a refund.'
      ]
    },
    {
      h: 'How a Coin purchase is paid for',
      paras: [
        'You move the money yourself. The [Wallet](/wallet) shows a bank account held in the name of Exposing Pvt Ltd, together with a QR, the price per Coin and the rupee total. You make an ordinary bank transfer or a QR payment, then file the request with the bank transfer number, the date and the amount, and attach a screenshot of the payment. If your bank issues a receipt file, you may attach that too, up to 2 MB.',
        'This shape decides everything below. The money is matched to your request by a person reading a bank record, not by a gateway holding it, so a refund is also paid by hand rather than reversed with one click.',
        'Because of that, the bank transfer number you write is what makes any of this possible. A request the desk cannot match to money that actually arrived is refused, and an ask for a refund on an unmatched payment cannot be settled either. Copy the reference from your own bank record rather than from a screenshot somebody sent you.'
      ]
    },
    {
      h: 'While a purchase is still pending',
      paras: [
        'From the moment you file a request until a staff member reads it against the money that arrived, the request is pending. Nothing has been added to your balance during that time, so there is nothing to refund: a pending request is an ask, not money we are holding. Only one coin request can stand on an account at a time.',
        'A pending request cannot be withdrawn from the Wallet screen. If you filed one by mistake, or the amount was wrong, write to [info@exposing.online](mailto:info@exposing.online) with the transfer number and ask for it to be closed. The desk refuses it, no Coin was ever added, and nothing needs returning. Until that is done, you cannot file a fresh request.',
        'If a request is refused, you are told why in the same sentence the desk writes. If money really did arrive against a request that was refused, or against no request at all, write to the same address with the transfer number and we trace it.'
      ]
    },
    {
      h: 'When a rupee refund is possible',
      paras: [
        'A refund is asked for in the [Wallet](/wallet), on one of your approved purchases, and the desk can only say yes when every one of these holds. The Coins from each purchase are tracked as their own lot, which is what lets the rule be about a single purchase rather than about your balance.',
      ],
      list: [
        'The purchase was approved. A pending request is not a refund case.',
        'Not one Coin from that purchase has been spent. A lot that is even partly used can never be refunded.',
        'The desk has not already refused a refund on that purchase. One refusal closes it for good.',
        'No other refund ask of yours is still open with the desk. One at a time.',
        'You have no promotion request pending. A campaign waiting for approval locks the wallet against a refund ask until it is decided.',
        'You attach the payment screenshot and write a reason. Both are required, and the reason is the sentence the desk reads.'
      ]
    },
    {
      h: 'When there is no refund',
      list: [
        'A purchase whose Coins were partly spent. The platform does not price a Coin by when it was bought, so there is no honest half-refund to compute.',
        'Coins spent on a campaign that ran. Reach was delivered, and reach was what was bought. A promotion is an estimate drawn from our own counters, never a guarantee of views, followers or sales, as the [Terms of Service](/legal/terms) states.',
        'A campaign you end yourself from your own screen. Ending it early on your choice credits nothing back.',
        'A campaign that ran to its end date, or one that had no end date and was stopped, since there is no unspent window to measure.',
        'A second ask on a purchase the desk has already refused.',
        'Coins that were in your balance when the account was closed for a breach of the [User Policy](/legal/user-policy). A balance does not survive being closed for breaking the rules.',
        'Anything you paid to another member, or to anybody outside the platform, including a person who said they were Exposing staff.',
        'A refund to a card. There is no card on this platform, so nothing can be pushed back to one.'
      ]
    },
    {
      h: 'The whole purchase or nothing',
      paras: [
        'There is no partial refund. When the desk agrees, it returns the rupees you paid for that purchase in full, because the purchase is one transfer matched to one lot, and splitting either one is how a money record stops being auditable.',
        'Filing the ask also locks that lot. From the moment the request is standing, those Coins cannot fund a campaign until the desk has answered. If you may need a campaign to start today, do not open a refund ask first.'
      ]
    },
    {
      h: 'How long it takes, and how the money arrives',
      paras: [
        'A refund request is handled within up to 3 business days. A weekend or a public holiday does not count towards that, so a request filed on a Friday is a Monday request.',
        'You get an answer either way, and the answer is mailed to you as well as shown in the Wallet. Approval and payment are two moments: the desk approves, then somebody at the platform makes the payout by hand through the bank, and that can take a further working day to reach your account.',
        'There is no automatic refund, no instant reversal and no self-service payout anywhere on the platform. A member screen can file the ask; only a staff seat can pay it, and a staff seat cannot pay a purchase it has already refused.',
        'You cannot be charged a fee for a refund, and nobody will ever ask you to pay one to receive it. If a message claims a refund is waiting behind a small transfer, it is not from us.'
      ]
    },
    {
      h: 'A campaign that did not run is credited in Coins',
      paras: [
        'A promotion you submit has spent nothing while it is pending, so a refusal needs no refund: the Coins simply stay in your balance.',
        'Once a campaign is approved its Coins leave the balance and its clock starts. If our staff stop that campaign before its end date, the part of the run that never happened is credited back pro-rata, measured from the day the campaign actually started rather than the day you ordered it. If our moderators remove the content behind a live campaign, the campaign is ended and the same unspent part is credited back.',
        'That credit is Coins, not rupees, and it lands in your balance to fund a later campaign. It is not a route to getting money off the platform: the only route to rupees is the untouched-lot rule in section 4.',
        'The reach a campaign gets is counted and shown to you as impressions, taps, profile visits and messages. Those numbers are our own counters, and a campaign that underperformed them is not a refund case, because no number was ever promised to you.'
      ]
    },
    {
      h: 'Wrong amounts, two transfers, and money sent elsewhere',
      paras: [
        'Less than the price: the desk sees the transfer that arrived, not the one you meant. It approves what matches, asks you for the rest, or refuses the request. Nothing is credited on trust and nothing is topped up from our side.',
        'More than the price: write to [info@exposing.online](mailto:info@exposing.online) with the transfer number rather than waiting for your ledger to balance itself. The extra rupees are returned by hand once the desk has matched the two records.',
        'Twice: two transfers for one request is one purchase and one credit. The second transfer is returned by hand, not converted into Coins.',
        'Sent somewhere else: a transfer to an account that is not ours is not something the platform can see or unwind, and we cannot refund money that never reached us. Check the account number and the name on the Wallet screen of exposing.online or the app itself, every time, and treat a number that arrives in a message as a fraud.'
      ]
    },
    {
      h: 'If you delete your account',
      paras: [
        'Closing your own account from [Settings](/settings) is free and takes a typed confirmation and a code, and it removes the wallet with it: the balance, the ledger and any lot that had not been refunded yet. A balance deleted along with the account is not returned afterwards.',
        'So the honest order is: spend the Coins, or ask for a refund on a purchase whose lot is untouched, and wait for the desk to answer, before you delete.',
        'An account closed by the platform for a breach of the [User Policy](/legal/user-policy) keeps no refund right either. What happens to your other data when an account ends, and the money records that stay behind for auditing, is in the [Privacy Policy](/legal/privacy).'
      ]
    },
    {
      h: 'Who decides, and where to write',
      paras: [
        'For a refund on an approved purchase: the [Wallet](/wallet), the purchase, the refund button, the screenshot and the reason.',
        'For everything the button does not cover, a pending request you want closed, money paid twice or too much, a campaign credit you believe is wrong, or a refund that was approved and never reached you: [info@exposing.online](mailto:info@exposing.online), with your username and the bank transfer number. Complaints about how a decision was handled go to [complaints@exposing.online](mailto:complaints@exposing.online), and the [Contact page](/contact) puts every mailbox in one place.',
        'A staff seat with the Coins desk permission reads the request against the money that arrived and writes the answer. Every decision is recorded with the seat that took it and the reason it gave, which is why a refusal is final rather than a matter of asking twice.',
        'The rest of the contract is in the [Terms of Service](/legal/terms), what may be posted is in the [User Policy](/legal/user-policy), and what we keep of your payment records is in the [Privacy Policy](/legal/privacy).'
      ]
    }
  ]
};

export const LEGAL_DOCS: Record<LegalDocId, LegalDocData> = {
  terms,
  privacy,
  'user-policy': userPolicy,
  cookies,
  'refund-policy': refund
};
