export type Role = 'superadmin' | 'admin' | 'moderator' | 'user';
export type SignupProvider = 'email' | 'google' | 'facebook' | 'apple';
export type ReactionKind = 'like' | 'love' | 'haha' | 'wow' | 'sad';

export interface User {
  id: string;
  email: string;
  username: string;
  name: string;
  role: Role;
  verified: boolean;
  /** Whether this face is at their screen. Only a room's member list answers it. */
  online?: boolean;
  // Only the session knows these two; a card for somebody else must stay silent
  // so merging it over a profile cannot invent account settings.
  emailVerified?: boolean;
  susp: Suspension | null;
  provider: SignupProvider;
  dob: string;
  country: string;
  province?: string;
  city?: string;
  bio?: string;
  avatar?: string;
  cover?: string;
  private?: boolean;
  twoStep?: boolean;
  /** Email a member about new followers as well as the in-app bell. */
  notifyEmail?: boolean;
  notifyFollowEmail?: boolean;
  /** Email about a sign-in, or a wrong password, from a browser never used before. */
  notifyLoginEmail?: boolean;
  /** Quote what a message says on the push card, or name the sender and nothing more. */
  notifyMessagePreview?: boolean;
  website?: string;
  phone?: string;
  links?: ProfileLink[];
  /** What staff have said publicly about this account, newest first. */
  notices?: Notice[];
  joined: number;
  coins: number;
  warning?: string | null;
}

/** A row in the About section. The url is http(s) only: it opens in a new tab. */
export interface ProfileLink {
  label: string;
  url: string;
}

export interface Suspension {
  until: number | null;
  reason: string;
}

/**
 * A sentence a seat put over one piece of content. It is not a report and not a
 * takedown: the thing stays up and everyone who reaches it reads this first.
 */
export interface Notice {
  id: string;
  text: string;
  /** The reason the seat wrote for the record, shown under the sentence. */
  reason?: string;
  by?: string;
  ts: number;
  /** True when a seat wrote it for the account alone — nobody else reads this one. */
  private?: boolean;
  /** The recipient's linked warning row, used to open the full detail page. */
  notificationId?: string;
}

export interface Post {
  id: string;
  uid: string;
  kind?: 'post' | 'reel';
  text: string;
  media: Media[];
  ts: number;
  status: 'live' | 'hidden' | 'removed';
  /** What staff have said publicly about this card, newest first. */
  notices?: Notice[];
  edited?: boolean;
  processingUntil?: number;
  removedReason?: string;
  mood?: string;
  place?: string;
  /** Set on a card that announces a profile or cover change instead of a caption. */
  activity?: 'profile' | 'cover';
  audience?: 'public' | 'followers';
  category?: string;
  /** Server-side aggregates: present in API mode, derived from `reactions` in demo mode. */
  likes?: number;
  comments?: number;
  /** How many times the link has been handed to someone else. */
  shares?: number;
  /** How many times a reel was watched. Reels are counted, photos are not. */
  views?: number;
  /** {kind: count} in API mode; undefined in demo mode (count the reaction rows instead). */
  reactionKinds?: Record<string, number>;
  /** The first people who reacted, in the order the card prints them. */
  people?: { id: string; name: string; kind: ReactionKind; me: boolean }[];
  /** The reaction this seat itself has on the post, as the server answered it. */
  myReaction?: ReactionKind;
  /** The same, per photo of a multi-picture post, keyed by media position. */
  myMediaReactions?: Record<number, ReactionKind>;
  promoted?: boolean;
  /**
   * Which campaign bought this row. The card is labelled from the server's own
   * answer, so a reader whose cache never held the campaign can still count the
   * tap they made on the advert they were actually shown.
   */
  promoId?: string;
  /**
   * The campaign card the feed placed on this row. The disclosure prints from it, so
   * a reader whose cache never pulled the shelf still learns who bought the advert.
   */
  promo?: Promotion;
}

export interface Media {
  type: 'image' | 'video';
  src?: string;
  gen?: string;
  dur?: number;
  w?: number;
  h?: number;
  blobId?: string;
  likes?: number;
  comments?: number;
  reactionKinds?: Record<string, number>;
}

export interface Comment {
  id: string;
  pid: string;
  parentId?: string;
  mediaIndex?: number;
  uid: string;
  text: string;
  ts: number;
  status: 'live' | 'hidden' | 'removed';
  /** What staff have said publicly about this comment, newest first. */
  notices?: Notice[];
  likes?: number;
  replies?: number;
  /** {kind: count} in API mode; undefined in demo mode (count the reaction rows instead). */
  reactionKinds?: Record<string, number>;
  /** The reaction this seat itself has on the comment, as the server answered it. */
  myReaction?: ReactionKind;
  /** True when the commenter owns the post — the server decides it, replies included. */
  isPostAuthor?: boolean;
}

export interface Follow {
  follower: string;
  following: string;
  ts: number;
  status?: 'pending' | 'accepted';
  /** Server id of a pending follow request; needed to accept or decline it. */
  rid?: string;
}

export interface Reaction {
  id: string;
  targetType: 'post' | 'comment' | 'media' | 'message';
  targetId: string;
  uid: string;
  kind: ReactionKind;
  ts: number;
}

export interface Save {
  uid: string;
  pid: string;
  ts: number;
}

export interface ListingSave {
  uid: string;
  lid: string;
  ts: number;
}

export type NotificationKind =
  | 'follow' | 'reaction' | 'comment' | 'message'
  | 'system' | 'promotion' | 'coins' | 'warning'
  | 'group_added' | 'group_removed' | 'group_admin' | 'group_deleted';

export interface Notification {
  id: string;
  uid: string;
  kind: NotificationKind;
  actor?: string;
  text: string;
  href?: string;
  ts: number;
  read: boolean;
}

export interface ChatQuote {
  id: string;
  from: string;
  name: string;
  text: string;
  deleted?: boolean;
}

export interface Message {
  id: string;
  from: string;
  to: string;
  text: string;
  ts: number;
  read: boolean;
  /** Receipt on my own messages: sent -> delivered -> read. Older rows without one read off `read`. */
  status?: 'sent' | 'delivered' | 'read';
  /** Only the inbox answers this: how many messages are still unread in the thread. */
  unread?: number;
  /** The room this word was said in, when it was said in one. A pair has no room. */
  room?: string;
  /** Who said it, as the server titled it. A room needs the name; a pair already knows. */
  senderName?: string;
  /** When I reworded this one. The bubble says "edited" from here, both ends see it. */
  edited?: number;
  /** Retracted by its sender: the row stays, its words are gone, the bubble says so. */
  deleted?: boolean;
  /** The row this message quotes, drawn as a chip above its own text. */
  reply?: ChatQuote | null;
  /** {kind: count} the pair cast on this row, as the server answered it. */
  reactionKinds?: Record<string, number>;
  /** This seat's own emoji on the row, so a reload keeps the chip it painted. */
  myReaction?: ReactionKind;
}

/**
 * A room, as the inbox and the info page answer it. `faces` are the members the
 * server picked to stand for the whole list (the avatars the row draws), and
 * `count` is how many people are really in there, the writer included.
 */
export interface Group {
  id: string;
  name: string;
  /** Who runs the room. A room whose admin signed away has none. */
  admin?: string;
  /** The admin's card, so the info page can name and link them without a second read. */
  adminCard?: User | null;
  mine?: boolean;
  faces?: User[];
  /** The room's own picture. Empty stands for none, and two faces speak for it. */
  avatar?: string;
  /** Everyone inside, read from the group info page. A card only carries faces. */
  members?: User[];
  count?: number;
  /** How many of the crowd are at their screen. A card that never asked leaves it out. */
  online?: number;
}

/**
 * One row of the inbox, which is a thread with a person or a room at the other
 * end. `key` is what the column files it under — the member id, or `g<roomId>` —
 * and it is the same string the server's inbox page answers with, so a row that
 * arrived on the live wire lands in the place the list already gave it.
 */
export interface Conversation {
  key: string;
  href: string;
  /** What the row is called and what the inbox search reads. */
  title: string;
  /** The person's handle, for the row's second line. A room has none. */
  handle: string;
  /** The person at the other end. A room has no single one, only its faces. */
  other: User | null;
  group?: Group;
  last: Message | null;
  unread: number;
  /** I follow them but we have never spoken — the band above the conversations. */
  suggested?: boolean;
}

export interface Listing {
  id: string;
  uid: string;
  title: string;
  desc: string;
  price: number;
  category: string;
  location: string;
  media: Media[];
  ts: number;
  status: 'active' | 'sold' | 'hidden' | 'removed';
  /** What staff have said publicly about this listing, newest first. */
  notices?: Notice[];
  /** The server's own answer: this offer is somebody's paid advert. */
  promoted?: boolean;
  /** Which campaign bought this row, so a tap on the card has something to count against. */
  promoId?: string;
  condition?: string;
  sellerName?: string;
  sellerUsername?: string;
}

export interface CoinRequest {
  id: string;
  uid: string;
  coins: number;
  amount: number;
  method: 'bank' | 'qr';
  reference: string;
  screenshot?: string;
  /** The receipt a bank hands over as a document instead of a picture. */
  pdf?: string;
  ts: number;
  status: 'pending' | 'approved' | 'rejected' | 'refunded';
  note?: string;
  /** The desk asked for a better screenshot and has not been answered yet. */
  proofAsked?: boolean;
  proofReason?: string;
  /** This buyer already answered an ask, so the row is waiting on the desk. */
  resubmitted?: boolean;
  /** Approved, untouched and nobody has asked yet, so the refund button belongs here. */
  refundable?: boolean;
  /** The buyer asked, and those coins are locked until the desk settles it. */
  refundRequested?: boolean;
  refunded?: boolean;
  /** The desk read the ask and turned it down, so the badge says so. */
  refundRefused?: boolean;
  /** A coin of this batch was spent, which closes the refund door for good. */
  refundSpent?: boolean;
  /** A promotion order is still with the desk, so no refund can be filed on top of it. */
  refundPromoPending?: boolean;
  /** Another purchase already holds the one refund ask this wallet is allowed. */
  refundOtherOpen?: boolean;
  /** Coins of this purchase the lock is holding. */
  locked?: number;
}

export interface LedgerEntry {
  id: string;
  uid: string;
  delta: number;
  kind: 'purchase' | 'spend' | 'refund' | 'admin';
  note: string;
  ts: number;
}

export interface Promotion {
  id: string;
  uid: string;
  targetType: 'post' | 'listing';
  targetId: string;
  packageId: string;
  category: string;
  ageMin: number;
  ageMax: number;
  country: string;
  cities?: string[];
  /** What has actually left the wallet — zero until a seat approves the order. */
  coins: number;
  /** The price the package quotes, whether or not it has been paid yet. */
  budget?: number;
  ts: number;
  starts?: number;
  ends: number;
  status: 'pending' | 'active' | 'paused' | 'ended' | 'rejected';
  impressions: number;
  clicks: number;
  /** Readers the paid card walked to the payer's own page. */
  profileVisits?: number;
  /** Readers who went on to actually write to the payer from this card. */
  messages?: number;
  /** Separate people the card was handed to, read off the reach ledger. */
  reach?: number;
  /** Coins per thousand showings, and per message. Absent while nothing has been charged. */
  cpm?: number | null;
  cpr?: number | null;
  /** Of the readers who tapped the card, how many sent the message. */
  conversionRate?: number | null;
  /** Everything anybody did with the card, as a share of the showings. */
  engagementRate?: number | null;
  /** Against the platform's own middle. Null until the card has been seen enough to rank. */
  quality?: 'above' | 'average' | 'below' | null;
  /** The last time the payer moved the audience themselves. Zero means never. */
  editedAt?: number;
  /** The server's own line naming what the campaign advertises, for a target the page never loaded. */
  targetLabel?: string;
}

export interface PromoPackage {
  id: string;
  name: string;
  coins: number;
  days: number;
  reach: string;
}

export interface Report {
  id: string;
  type: 'post' | 'comment' | 'listing' | 'profile';
  targetId: string;
  by: string;
  reason: string;
  note: string;
  ts: number;
  status: 'open' | 'dismissed' | 'actioned';
  reporterUsername?: string;
}

export interface Audit {
  id: string;
  ts: number;
  actor: string;
  action: string;
  target: string;
  reason: string;
}

export interface FeatureFlags {
  video: boolean;
  marketplace: boolean;
  wallet: boolean;
  messages: boolean;
  promotion: boolean;
  googleLogin: boolean;
  facebookLogin: boolean;
  appleLogin: boolean;
}

/** The size one post is allowed to be, the console's post limits desk decides. */
export interface PostLimits {
  textChars: number;
  photoCount: number;
  photoMb: number;
  videoCount: number;
  videoSeconds: number;
  videoMb: number;
}

export interface Settings {
  threshold: number;
  coinPrice: number;
  minPurchase: number;
  limits: PostLimits;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  qrImage?: string;
  features: FeatureFlags;
  packages: PromoPackage[];
  categories: string[];
  /** Set when the server has a real Google OAuth app; the SPA then loads GIS. */
  googleClientId?: string;
  /**
   * The public half of the bot check. Set means the credential forms draw a widget;
   * empty means they stay exactly as they were.
   */
  turnstileSiteKey?: string;
  /**
   * The wording the console's desk writes for the first load: the sentence on
   * the card, the line under it, and the contacts below that. Empty until a seat
   * says something, because the platform's own wording is what the server sends.
   * `shown` is the switch beside those boxes: off means the desk told the platform
   * to show a newcomer nothing, with the lines still written behind it.
   */
  wording?: {
    shown?: boolean;
    message?: string;
    tagline?: string;
    contact?: { label: string; value: string }[];
  };
}

export interface Database {
  users: User[];
  posts: Post[];
  comments: Comment[];
  follows: Follow[];
  /** User ids this seat has blocked, plus the ids of seats that blocked it — the pair is closed from both sides. */
  blocks?: string[];
  reactions: Reaction[];
  saves: Save[];
  listingSaves?: ListingSave[];
  notifications: Notification[];
  messages: Message[];
  listings: Listing[];
  coinRequests: CoinRequest[];
  ledger: LedgerEntry[];
  promotions: Promotion[];
  reports: Report[];
  audit: Audit[];
  settings: Settings;
  meId: string | null;
  lang: 'en' | 'ne';
  seedVersion?: number;
  /** Server unread counters — the only badge source that is not windowed into the cache. */
  unread?: { notifications: number; messages: number };
  /** Server clock, used to price promotion windows and expiring locks. */
  serverTime?: number;
  /**
   * Live profile totals keyed by lowercase username. The server re-reads them
   * on every profile visit; the seat's own writes move them between visits so
   * the numbers answer without a refresh.
   */
  personStats?: Record<string, { posts: number; followers: number; following: number }>;
  /** User ids whose threads this seat deleted from its inbox; a new message from them puts the thread back. */
  hiddenConversations?: string[];
  /** Group rooms this seat is in, as the inbox and the info page answered them. */
  groups?: Group[];
}

export type ThemeMode = 'light' | 'dark';

export interface ComposerState {
  postId: string | null;
  media: Media[];
}