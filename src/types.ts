import type { AuthorNoteTheme, AuthorTagType } from '../utils/ageCompliance';

export type { AuthorNoteTheme, AuthorTagType };

export interface AppUser {
  uid: string;
  email: string;
  username: string;
  birthday?: string;
  avatar: string;
  role: 'reader' | 'author' | 'owner';
  createdAt: string;
  onboarded?: boolean;
  filterR18?: boolean;
  autoBlurR18?: boolean;
  status?: 'active' | 'frozen' | 'banned' | 'deactivated';
  isDeactivated?: boolean;
  deactivatedAt?: string | null;
  isBanned?: boolean;
  wasBanned?: boolean;
  banReason?: string;
  bannedUntil?: string | null;
  level?: 'normal' | 'signed' | 'vip'; // Author contracts levels
  authorTag?: AuthorTagType; // Creator classification: 'all_ages' | 'r18'
  authorNoteTheme?: AuthorNoteTheme; // Author note card aesthetic theme
  authorSchedule?: string; // Structured update cadence / schedule
  updatePlan?: string; // Author update plan / schedule & notes
  lastPunchIn?: string; // ISO timestamp of last punch-in
  punchInStreak?: number; // Punch-in streak days
  lastCheckInDate?: string; // YYYY-MM-DD format for consecutive check-ins
  streakDays?: number; // Consecutive check-in streak count
  badges?: string[]; // Unlocked badge IDs/names
  ageConfirmed?: boolean; // R18 reading age confirmation
  isMuted?: boolean; // Mute state
}

export interface Series {
  id: string;
  authorId: string;
  authorName?: string;
  title: string;
  description?: string;
  coverImage?: string;
  status: 'ongoing' | 'completed' | 'hiatus'; // 连载中 | 已完结 | 已停更
  hasR18Content?: boolean; // 是否包含 R-18 博文
  postsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface WritingSubscription {
  id: string; // userId_authorId
  userId: string;
  username: string;
  authorId: string;
  authorName: string;
  createdAt: string;
}

export interface Post {
  id: string;
  title: string;
  content: string;
  authorId: string;
  authorName: string;
  authorAvatar?: string;
  images: string[];
  coverImage?: string;
  likes: number;
  likers: string[];
  status: 'draft' | 'published';
  createdAt: string;
  updatedAt: string;
  isR18?: boolean;
  tags?: string[]; // Content tagging e.g., '纯爱', '虐心', '架空'
  isPinned?: boolean; // Pin to top
  isRecommended?: boolean; // Station master recommendation
  recommendedAt?: string | null; // Recommendation timestamp
  publishAt?: string | null; // Scheduled publishing timestamp
  lastEditedAt?: string | null; // Modified edited indicator
  views?: number; // Read counts
  collects?: number; // Total collections
  shortId?: string; // Random 6-digit collision-free sharing ID
  seriesId?: string; // Associated Series ID
  seriesTitle?: string; // Associated Series Title
  seriesOrder?: number; // Order index within the series
  minLevel?: number; // Minimum reader level required
}

export interface Follow {
  id?: string;
  followerId: string;
  followerName: string;
  followerAvatar: string;
  followingId: string;
  followingName: string;
  followingAvatar: string;
  createdAt: string;
}

export interface Notification {
  id: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  type: 'new_post' | 'follow' | 'like' | 'system' | 'private_message';
  title: string;
  body: string;
  postId?: string;
  postTitle?: string;
  read: boolean;
  createdAt: string;
}

export interface Bookmark {
  id: string; // combination 'userId_postId'
  userId: string;
  postId: string;
  postTitle: string;
  authorName: string;
  postAuthor?: string;
  coverImage?: string;
  postCover?: string;
  state: 'want' | 'reading' | 'read'; // 想读 / 在读 / 已读
  status?: 'want' | 'reading' | 'read';
  isR18?: boolean;
  progress: number; // Reading progress %
  updatedAt: string;
}

export interface HistoryItem {
  id: string; // combination 'userId_postId'
  userId: string;
  postId: string;
  postTitle: string;
  authorName: string;
  coverImage?: string;
  isR18?: boolean;
  progress: number; // scroll progress percentage
  updatedAt: string;
}

export interface CommentReply {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface Comment {
  id: string;
  postId: string;
  userId: string;
  username: string;
  avatar: string;
  content: string;
  createdAt: string;
  replies?: CommentReply[]; // Nested array for author/owner replies
}

export type ReportTargetType = 'post' | 'user';
export type ReportCategory = 'normal' | 'secondary_ban_evasion';

export interface Report {
  id: string;
  targetType?: ReportTargetType;
  postId: string;
  postTitle: string;
  targetUserId?: string;
  targetUsername?: string;
  targetUserAvatar?: string;
  targetUserRole?: AppUser['role'];
  reportCategory?: ReportCategory;
  evidenceUrls?: string[];
  autoHandled?: boolean;
  matchedBannedUserId?: string;
  matchedBannedUsername?: string;
  adminNote?: string;
  handledAt?: string | null;
  reporterId: string;
  reporterName: string;
  reason: string;
  details: string;
  status: 'pending' | 'resolved' | 'invalid';
  createdAt: string;
}

export interface AuthorApplication {
  id: string; // userId
  userId: string;
  username: string;
  email: string;
  bio: string;
  sampleContent: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectReason?: string;
  createdAt: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  active: boolean;
}

export interface Message {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  recipientId: string;
  recipientName: string;
  recipientAvatar?: string;
  body?: string;
  content?: string;
  read?: boolean;
  isSilent?: boolean;
  createdAt: string;
}

// Interactive Features Interfaces
export interface ShortReview {
  id: string;
  postId: string;
  userId: string;
  username: string;
  avatar: string;
  content: string;
  isFeatured: boolean;
  createdAt: string;
}

export interface AuthorQuestion {
  id: string;
  postId: string;
  userId: string;
  username: string;
  avatar: string;
  question: string;
  answer?: string;
  answeredAt?: string;
  createdAt: string;
}

export interface BountyClaim {
  id: string;
  userId: string;
  username: string;
  avatar: string;
  storyTitle: string;
  storyLink: string;
  comment: string;
  isAccepted: boolean;
  createdAt: string;
}

export interface StoryBounty {
  id: string;
  userId: string;
  username: string;
  avatar: string;
  title: string;
  description: string;
  rewardAmount: number;
  status: 'open' | 'claimed' | 'closed';
  claims: BountyClaim[];
  createdAt: string;
}

export interface CPCandidate {
  id: string;
  title: string;
  subTitle?: string;
  quote?: string;
  name?: string;
  description?: string;
  votesCount?: number;
  votes?: number;
  tags?: string[];
  voters?: string[];
  createdAt?: string;
}

export interface CPVoterLog {
  id?: string;
  candidateId: string;
  userId: string;
  username?: string;
  pollId?: string;
  votedAt: string;
}

export interface CPVoteTheme {
  id: string;
  title: string;
  description: string;
  isActive: boolean;
  candidates: CPCandidate[];
  createdAt: string;
}

export interface UserStreak {
  id: string; // userId
  userId: string;
  username: string;
  streakCount: number;
  lastCheckedIn: string; // YYYY-MM-DD
  history: string[]; // List of checked-in dates (YYYY-MM-DD)
  badges: string[]; // Earned virtual badges e.g., '初来乍到', '连续七天', '点赞狂魔'
  updatedAt: string;
}

export interface Booklist {
  id: string;
  userId: string;
  username: string;
  userAvatar?: string;
  title: string;
  description: string;
  postIds: string[]; // List of post IDs in the booklist
  postsInfo?: { id: string; title: string; authorName: string }[]; // Cached metadata
  likes: number;
  likers: string[]; // User IDs who liked this booklist
  createdAt: string;
}

export interface ReadingTimeStats {
  id: string; // userId
  userId: string;
  totalMinutes: number;
  monthlyMinutes: number;
  weeklyMinutes: number;
  lastReadDate?: string; // YYYY-MM-DD
  history?: { [dateStr: string]: number }; // dateStr (YYYY-MM-DD) -> minutes
}

export interface CampaignEvent {
  id: string;
  title: string;
  description: string;
  type: 'writing_challenge' | 'reading_punch' | 'cp_contest';
  rules: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  participantCount: number;
  participants: string[]; // User IDs
  rewards: string; // Reward text
  createdAt: string;
}

export interface AuthorReport {
  id: string; // authorId_month (e.g. uid_2026-07)
  authorId: string;
  authorName: string;
  month: string; // YYYY-MM
  newViews: number;
  newLikes: number;
  newCollects: number;
  newFollowers: number;
  topArticleTitle: string;
  topArticleViews: number;
  keywords: string[]; // Word cloud mock tags
  createdAt: string;
}

