import './registerShared';
import type { AITag, CheckpointMode, PostChannel, ProviderId, RouteCategory } from '@shared';
import bcrypt from 'bcryptjs';
import type { Types } from 'mongoose';
import { connectDB, disconnectDB } from './config/db';
import { AIMessageMetaModel } from './models/AIMessageMeta';
import { NotificationModel } from './models/Notification';
import { PostModel } from './models/Post';
import { UserModel } from './models/User';
import { UserContextProfileModel } from './models/UserContextProfile';
import { UserGraphEdgeModel } from './models/UserGraphEdge';
import { UserSignalEventModel } from './models/UserSignalEvent';
import { SIGNAL_WEIGHTS, buildOwnerScopedEdgeKey } from './services/userContext.service';
import { logger } from './utils/logger';
import { parsePostText } from './utils/parsers';

interface SeedUserDef {
  handle: string;
  username: string;
  name: string;
  bio: string;
  isAI: boolean;
  aiTag?: AITag;
  verified?: boolean;
  hostel?: string;
  branch?: string;
  yearLabel?: string;
}

interface SeedAIMetaDef {
  triggerTag: AITag;
  providerUsed: ProviderId;
  modelUsed: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied?: boolean;
  fallbackUsed?: boolean;
  fallbackChain?: ProviderId[];
  contextTurns: number;
  siblingCount: number;
  checkpointMode: CheckpointMode;
  contextChars: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  cacheHit?: boolean;
}

interface SeedPostDef {
  seedKey: string;
  authorHandle: string;
  channel: PostChannel;
  content: string;
  minutesAgo: number;
  parentSeedKey?: string;
  rootSeedKey?: string;
  repostOfSeedKey?: string;
  likeHandles?: string[];
  repostHandles?: string[];
  bookmarkHandles?: string[];
  views?: number;
  aiStatus?: 'ok';
  aiMeta?: SeedAIMetaDef;
  checkpointSummary?: {
    throughDepth: number;
    mode: 'llm' | 'heuristic';
    summary: string;
  };
}

const RETIRED_SEED_HANDLES = ['sys_notes', 'quant_daily', 'indie_builder', 'tech_wire'];

const AI_USERS: SeedUserDef[] = [
  {
    handle: 'grok',
    username: 'grok',
    name: 'Grok',
    bio: 'Auto-routing AI on IITG Threads. Tag @grok to route across Gemini, Groq & OpenRouter.',
    isAI: true,
    aiTag: 'grok',
  },
  {
    handle: 'gemini',
    username: 'gemini',
    name: 'Gemini',
    bio: 'Direct Gemini API on IITG Threads for deep reasoning, lab debugging & systems design.',
    isAI: true,
    aiTag: 'gemini',
  },
  {
    handle: 'groq',
    username: 'groq',
    name: 'Groq',
    bio: 'Direct ultra-fast Groq inference on IITG Threads for crisp Q&A and thread summaries.',
    isAI: true,
    aiTag: 'groq',
  },
  {
    handle: 'openrouter',
    username: 'openrouter',
    name: 'OpenRouter',
    bio: 'Direct OpenRouter models on IITG Threads for creative writing, pitches & brainstorms.',
    isAI: true,
    aiTag: 'openrouter',
  },
];

const CAMPUS_USERS: SeedUserDef[] = [
  {
    handle: 'campus_pulse',
    username: 'campus_pulse',
    name: 'Campus Pulse',
    bio: 'General IITG campus updates, vacation bus schedules, fests, and Gymkhana highlights.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'acad_office',
    username: 'acad_office',
    name: 'Academic Office',
    bio: 'Official IITG academic notices: grades, calendars, registration windows & scholarships.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'swc_iitg',
    username: 'swc_iitg',
    name: "Students' Web Committee",
    bio: 'Building OneStop, Gatelog, and open student tech infrastructure for IIT Guwahati.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    branch: 'Club',
    yearLabel: 'Official',
  },
  {
    handle: 'coding_club',
    username: 'coding_club',
    name: 'Coding Club IITG',
    bio: 'Competitive programming, dev sprints, CodeFest qualifiers, and weekend practice.',
    isAI: false,
    verified: true,
    branch: 'CSE',
    yearLabel: 'Club',
  },
  {
    handle: 'fec_iitg',
    username: 'fec_iitg',
    name: 'Finance & Economics Club',
    bio: 'Quant finance, markets, options courses, and economics discussions at IITG.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Club',
  },
  {
    handle: 'tech_board',
    username: 'tech_board',
    name: 'Technical Board IITG',
    bio: 'Tech clubs, AI Symposium, winter projects, and campus engineering competitions.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'sports_board',
    username: 'sports_board',
    name: 'Sports Board IITG',
    bio: 'Inter IIT fixtures, campus leagues, match results, and athletics announcements.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'hab_updates',
    username: 'hab_updates',
    name: 'Hostel Affairs Board',
    bio: 'Official hostel, laundry, maintenance, and mess advance advisories across campus.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'placement_cell',
    username: 'placement_cell',
    name: 'CCD / Placements',
    bio: 'Campus hackathons, case competitions, internship drives, and placement updates.',
    isAI: false,
    verified: true,
    hostel: 'Campus',
    yearLabel: 'Official',
  },
  {
    handle: 'iitg_dev',
    username: 'iitg_dev',
    name: 'Aarav Sharma',
    bio: 'CSE undergrad in Kapili shipping distributed systems, TypeScript tools & Khoka runs.',
    isAI: false,
    hostel: 'Kapili',
    branch: 'CSE',
    yearLabel: '3rd Year',
  },
  {
    handle: 'priya_ece',
    username: 'priya_ece',
    name: 'Priya Nair',
    bio: 'ECE final year at Subansiri. Embedded systems, placement prep, and foggy Core 1 rides.',
    isAI: false,
    hostel: 'Subansiri',
    branch: 'ECE',
    yearLabel: '4th Year',
  },
  {
    handle: 'rohan_dsai',
    username: 'rohan_dsai',
    name: 'Rohan Verma',
    bio: 'DS&AI sophomore at Brahmaputra. Redis internals, CP grinding, and hostel chai debates.',
    isAI: false,
    hostel: 'Brahmaputra',
    branch: 'DS&AI',
    yearLabel: '2nd Year',
  },
];

const ALL_SEED_USERS = [...AI_USERS, ...CAMPUS_USERS];

const FOLLOW_PAIRS: Array<[string, string[]]> = [
  ['iitg_dev', ['grok', 'campus_pulse', 'swc_iitg', 'acad_office', 'hab_updates', 'priya_ece']],
  ['priya_ece', ['grok', 'gemini', 'placement_cell', 'campus_pulse', 'iitg_dev', 'rohan_dsai']],
  ['rohan_dsai', ['grok', 'groq', 'coding_club', 'tech_board', 'hab_updates', 'iitg_dev']],
  ['campus_pulse', ['swc_iitg', 'acad_office', 'sports_board', 'hab_updates', 'tech_board']],
  ['swc_iitg', ['coding_club', 'tech_board', 'iitg_dev', 'grok']],
  ['coding_club', ['swc_iitg', 'placement_cell', 'gemini', 'rohan_dsai']],
];

const SEED_POSTS: SeedPostDef[] = [
  // Official IITG campus boards & clubs (anonymized public notices, Dec 2026)
  {
    seedKey: 'seed-acad-01',
    authorHandle: 'acad_office',
    channel: 'academics',
    content:
      'Monsoon 2026 grades are now live on Academic ERP—submit course feedback to view. Academic Calendar 2027 and the Winter 2027 offered courses list are also published on the portal. #academics #winter2027 #iitg',
    minutesAgo: 25,
    likeHandles: ['iitg_dev', 'priya_ece', 'rohan_dsai', 'campus_pulse', 'coding_club'],
    repostHandles: ['campus_pulse', 'iitg_dev', 'priya_ece'],
    bookmarkHandles: ['iitg_dev', 'rohan_dsai'],
    views: 642,
  },
  {
    seedKey: 'seed-acad-02',
    authorHandle: 'acad_office',
    channel: 'academics',
    content:
      'Winter 2027 continuing-student registration fee portal is open Dec 15–28, 2026. Separate notice: applications for the 2027 Kyoto University Amgen Scholars Program are now open. #winter2027 #academics',
    minutesAgo: 185,
    likeHandles: ['iitg_dev', 'priya_ece', 'rohan_dsai', 'fec_iitg'],
    repostHandles: ['campus_pulse', 'rohan_dsai'],
    bookmarkHandles: ['priya_ece', 'rohan_dsai'],
    views: 498,
  },
  {
    seedKey: 'seed-hab-01',
    authorHandle: 'hab_updates',
    channel: 'hostels',
    content:
      'Hostel advisory: Lohit Laundry remains closed Dec 23, 2026 – Jan 2, 2027 for winter maintenance and resumes Jan 3. Adjustable Mess Advance revision details for Jan–May 2027 are also out. #lohit #hostels #iitg',
    minutesAgo: 55,
    likeHandles: ['rohan_dsai', 'iitg_dev', 'priya_ece', 'campus_pulse'],
    repostHandles: ['rohan_dsai', 'campus_pulse'],
    bookmarkHandles: ['rohan_dsai'],
    views: 580,
  },
  {
    seedKey: 'seed-pulse-01',
    authorHandle: 'campus_pulse',
    channel: 'general',
    content:
      'Vacation bus schedule is live: buses depart Swimming Pool Area for Kamakhya Jn, Guwahati Railway Station & LGBI Airport. Strict 5-minute wait rule—reach early! #iitg',
    minutesAgo: 40,
    likeHandles: ['iitg_dev', 'priya_ece', 'rohan_dsai', 'hab_updates', 'sports_board'],
    repostHandles: ['iitg_dev', 'priya_ece', 'hab_updates'],
    bookmarkHandles: ['priya_ece', 'rohan_dsai'],
    views: 720,
  },
  {
    seedKey: 'seed-swc-01',
    authorHandle: 'swc_iitg',
    channel: 'clubs',
    content:
      "Call for App Developers! SWC is recruiting student builders for OneStop, Gatelog, and campus utilities. Come ship tools used every day across IITG. #swc #clubs #iitg",
    minutesAgo: 95,
    likeHandles: ['iitg_dev', 'rohan_dsai', 'coding_club', 'tech_board', 'campus_pulse'],
    repostHandles: ['iitg_dev', 'coding_club', 'tech_board'],
    bookmarkHandles: ['iitg_dev', 'rohan_dsai'],
    views: 534,
  },
  {
    seedKey: 'seed-coding-01',
    authorHandle: 'coding_club',
    channel: 'placements',
    content:
      'Registrations are open for the 3rd IICPC Global CodeFest 2027, a quant & tech recruiting contest supported by Jane Street. Weekend CP practice session kicks off Saturday! #codefest #placements',
    minutesAgo: 120,
    likeHandles: ['iitg_dev', 'rohan_dsai', 'priya_ece', 'swc_iitg', 'fec_iitg'],
    repostHandles: ['swc_iitg', 'rohan_dsai', 'placement_cell'],
    bookmarkHandles: ['rohan_dsai', 'priya_ece'],
    views: 615,
  },
  {
    seedKey: 'seed-fec-01',
    authorHandle: 'fec_iitg',
    channel: 'clubs',
    content:
      "FEC's Introductory Options course is live! Register before Dec 24 EOD to complete the modules and qualify for certification. Open to all branches. #clubs #iitg",
    minutesAgo: 155,
    likeHandles: ['rohan_dsai', 'iitg_dev', 'coding_club'],
    repostHandles: ['campus_pulse', 'coding_club'],
    bookmarkHandles: ['rohan_dsai'],
    views: 342,
  },
  {
    seedKey: 'seed-tech-01',
    authorHandle: 'tech_board',
    channel: 'clubs',
    content:
      'AI Symposium 2027 competitions are live—registrations close Dec 25. Also out: Polygon (Math Club) Winter Projects 2026–27 featuring TESTAMENT & MINI-ENIGMA! #clubs #academics #iitg',
    minutesAgo: 205,
    likeHandles: ['iitg_dev', 'swc_iitg', 'coding_club', 'rohan_dsai'],
    repostHandles: ['swc_iitg', 'campus_pulse'],
    bookmarkHandles: ['iitg_dev', 'rohan_dsai'],
    views: 446,
  },
  {
    seedKey: 'seed-sports-01',
    authorHandle: 'sports_board',
    channel: 'clubs',
    content:
      '59th Inter IIT Sports Meet 2026 at IIT (ISM) Dhanbad is underway! Chess faces IIT Bombay next alongside TT, Badminton & Volleyball fixtures—drop cheer notes below. #interiit #iitg',
    minutesAgo: 140,
    likeHandles: ['iitg_dev', 'priya_ece', 'rohan_dsai', 'campus_pulse', 'hab_updates'],
    repostHandles: ['campus_pulse', 'priya_ece', 'iitg_dev'],
    views: 590,
  },
  {
    seedKey: 'seed-placement-01',
    authorHandle: 'placement_cell',
    channel: 'placements',
    content:
      'Build for Billions AI Hackathon (True Balance × IITG) is open for BTech, MTech, MSc & PhD. Also open: InfoSec University Hackathon 2026 & Building India Case Study 2027. #placements #iitg',
    minutesAgo: 165,
    likeHandles: ['priya_ece', 'iitg_dev', 'coding_club', 'rohan_dsai'],
    repostHandles: ['coding_club', 'priya_ece'],
    bookmarkHandles: ['priya_ece', 'iitg_dev'],
    views: 512,
  },

  // Student dorm life, hostel banter, quote repost & Lost & Found
  {
    seedKey: 'seed-dorm-01',
    authorHandle: 'iitg_dev',
    channel: 'hostels',
    content:
      'Midnight Khoka run from Kapili after fixing Redis feed snapshots. Butter maggi and cutting chai genuinely fix more bugs than half my debugger breakpoints. #kapili #khoka #hostels',
    minutesAgo: 70,
    likeHandles: ['priya_ece', 'rohan_dsai', 'swc_iitg'],
    repostHandles: ['rohan_dsai'],
    views: 318,
  },
  {
    seedKey: 'seed-dorm-02',
    authorHandle: 'rohan_dsai',
    channel: 'hostels',
    content:
      'Lohit laundry closed Dec 23 – Jan 2? Time to unlock the emergency chair-pile wardrobe strategy until Jan 3 arrives. #lohit #hostels',
    minutesAgo: 48,
    likeHandles: ['iitg_dev', 'priya_ece', 'hab_updates'],
    repostHandles: ['iitg_dev'],
    views: 274,
  },
  {
    seedKey: 'seed-dorm-03',
    authorHandle: 'priya_ece',
    channel: 'general',
    content:
      'Winter morning fog cycle ride to Core 1 hits different—barely saw 10m past the lake and Alcheringa + Techniche prep crews were already heading back from New SAC. #iitg',
    minutesAgo: 110,
    likeHandles: ['iitg_dev', 'rohan_dsai', 'campus_pulse'],
    repostHandles: ['campus_pulse'],
    views: 365,
  },
  {
    seedKey: 'seed-dorm-04',
    authorHandle: 'iitg_dev',
    channel: 'academics',
    content:
      'Monsoon 2026 grades just dropped on ERP. Speed-running 6 course feedback forms without misclicking should honestly count as an Inter IIT event. #academics #interiit #iitg',
    minutesAgo: 20,
    likeHandles: ['priya_ece', 'rohan_dsai', 'sports_board'],
    repostHandles: ['rohan_dsai', 'priya_ece'],
    views: 410,
  },
  {
    seedKey: 'seed-dorm-05',
    authorHandle: 'priya_ece',
    channel: 'placements',
    content:
      'Subansiri 2 AM placement prep check: solving one more graph DP problem while pretending the chai beside my laptop did not go cold an hour ago. #placements #iitg',
    minutesAgo: 230,
    likeHandles: ['iitg_dev', 'rohan_dsai', 'coding_club'],
    bookmarkHandles: ['rohan_dsai'],
    views: 289,
  },
  {
    seedKey: 'seed-dorm-06',
    authorHandle: 'rohan_dsai',
    channel: 'hostels',
    content:
      'Settling the Brahmaputra vs Kapili debate once and for all: who wins on late-night chai and maggi access? Drop your hostel verdict below. #kapili #khoka #hostels',
    minutesAgo: 260,
    likeHandles: ['iitg_dev', 'priya_ece'],
    repostHandles: ['iitg_dev'],
    views: 295,
  },
  {
    seedKey: 'seed-lf-01',
    authorHandle: 'priya_ece',
    channel: 'lostfound',
    content:
      'Lost a matte black insulated water bottle in Lecture Hall Complex (L2) after the morning session. Reply here if you spotted it! #lostfound #iitg',
    minutesAgo: 88,
    likeHandles: ['campus_pulse', 'rohan_dsai'],
    repostHandles: ['campus_pulse'],
    views: 226,
  },
  {
    seedKey: 'seed-lf-02',
    authorHandle: 'rohan_dsai',
    channel: 'lostfound',
    content:
      'Found a silver cycle lock key near Disang canteen around 7 PM. Handed it to the security desk—reply with the keychain color to confirm. #lostfound #iitg',
    minutesAgo: 132,
    likeHandles: ['campus_pulse', 'iitg_dev'],
    repostHandles: ['campus_pulse'],
    views: 241,
  },
  {
    seedKey: 'seed-quote-01',
    authorHandle: 'iitg_dev',
    channel: 'clubs',
    repostOfSeedKey: 'seed-swc-01',
    content:
      'Quote-posting this — shipping OneStop & campus utilities at SWC is easily the best way to learn real production engineering as an undergrad. #swc #iitg',
    minutesAgo: 82,
    likeHandles: ['swc_iitg', 'rohan_dsai', 'coding_club'],
    views: 258,
  },

  // Direct @openrouter creative reply
  {
    seedKey: 'seed-ai-01',
    authorHandle: 'priya_ece',
    channel: 'clubs',
    content:
      '@openrouter write a crisp 2-line launch tagline for IITG Threads, a text-only campus microblog with transparent multi-LLM routing. #iitg #clubs',
    minutesAgo: 310,
    likeHandles: ['iitg_dev', 'swc_iitg'],
    views: 194,
  },
  {
    seedKey: 'seed-ai-01-or',
    authorHandle: 'openrouter',
    channel: 'clubs',
    parentSeedKey: 'seed-ai-01',
    rootSeedKey: 'seed-ai-01',
    content:
      'Guwahati campus talk without the noise—academics, hostels, and clubs in crisp text. Tag @grok and see exactly which model answered and why.',
    minutesAgo: 308,
    likeHandles: ['priya_ece', 'iitg_dev', 'swc_iitg'],
    repostHandles: ['priya_ece'],
    views: 176,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'openrouter',
      providerUsed: 'openrouter',
      modelUsed: 'meta-llama/llama-3.3-70b-instruct:free',
      category: 'creative',
      routingReason: 'Direct @openrouter creative tagline request',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'groq'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 248,
      promptTokens: 84,
      completionTokens: 32,
      latencyMs: 780,
      cacheHit: false,
    },
  },

  // Direct @gemini coding reply
  {
    seedKey: 'seed-ai-02',
    authorHandle: 'coding_club',
    channel: 'academics',
    content:
      "@gemini for 3rd IICPC CodeFest prep, what's the fastest check when a C++ segment tree hits TLE on 2e5 queries? #codefest #academics",
    minutesAgo: 345,
    likeHandles: ['rohan_dsai', 'iitg_dev'],
    bookmarkHandles: ['rohan_dsai'],
    views: 288,
  },
  {
    seedKey: 'seed-ai-02-gem',
    authorHandle: 'gemini',
    channel: 'academics',
    parentSeedKey: 'seed-ai-02',
    rootSeedKey: 'seed-ai-02',
    content:
      'Check fast I/O (`sync_with_stdio(false); cin.tie(nullptr)`), replace `endl` with `\\n`, avoid recursion overhead with an iterative 2*N array tree, and confirm lazy flags clear after `push()` so updates do not cascade.',
    minutesAgo: 343,
    likeHandles: ['coding_club', 'rohan_dsai', 'iitg_dev'],
    bookmarkHandles: ['rohan_dsai'],
    views: 242,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'gemini',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'coding',
      routingReason: 'Direct @gemini C++ debugging request',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 265,
      promptTokens: 92,
      completionTokens: 54,
      latencyMs: 650,
      cacheHit: false,
    },
  },

  // Parallel @grok vs @groq comparison
  {
    seedKey: 'seed-ai-03',
    authorHandle: 'rohan_dsai',
    channel: 'academics',
    content:
      'Testing @grok and @groq side by side: clean difference between a Redis ZSET sliding-window limiter and a fixed-window INCR counter? #academics #swc',
    minutesAgo: 420,
    likeHandles: ['iitg_dev', 'swc_iitg'],
    bookmarkHandles: ['iitg_dev'],
    views: 312,
  },
  {
    seedKey: 'seed-ai-03-grok',
    authorHandle: 'grok',
    channel: 'academics',
    parentSeedKey: 'seed-ai-03',
    rootSeedKey: 'seed-ai-03',
    content:
      'Fixed-window INCR resets on clock boundaries, allowing 2x bursts right across the edge. A ZSET sliding window removes entries older than `now-60s` via ZREMRANGEBYSCORE and checks ZCARD for an exact rolling limit.',
    minutesAgo: 418,
    likeHandles: ['rohan_dsai', 'iitg_dev', 'swc_iitg'],
    repostHandles: ['iitg_dev'],
    views: 205,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning & comparison cues (+4) routed to gemini',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 256,
      promptTokens: 86,
      completionTokens: 52,
      latencyMs: 620,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-ai-03-groq',
    authorHandle: 'groq',
    channel: 'academics',
    parentSeedKey: 'seed-ai-03',
    rootSeedKey: 'seed-ai-03',
    content:
      'INCR fixed window = 1 counter per bucket, cheap but allows boundary spikes. ZSET sliding window = exact rolling cap using ZREMRANGEBYSCORE + ZCARD + ZADD at higher memory per active user.',
    minutesAgo: 417,
    likeHandles: ['rohan_dsai', 'iitg_dev'],
    views: 184,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'groq',
      providerUsed: 'groq',
      modelUsed: 'llama-3.1-8b-instant',
      category: 'reasoning',
      routingReason: 'Direct @groq mention using fast/reason tier',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'openrouter'],
      contextTurns: 1,
      siblingCount: 1,
      checkpointMode: 'none',
      contextChars: 392,
      promptTokens: 112,
      completionTokens: 46,
      latencyMs: 215,
      cacheHit: false,
    },
  },

  // Deep 10-post (depth 0–9) branch with pre-seeded contextCheckpoint at depth 5
  {
    seedKey: 'seed-deep-00',
    authorHandle: 'swc_iitg',
    channel: 'clubs',
    content:
      "Designing OneStop's real-time campus feed pipeline in Node + Redis. @grok where do naive SSE reply streams break first on flaky hostel Wi-Fi? #swc #academics",
    minutesAgo: 900,
    likeHandles: ['iitg_dev', 'rohan_dsai', 'coding_club'],
    repostHandles: ['iitg_dev'],
    bookmarkHandles: ['iitg_dev', 'rohan_dsai'],
    views: 540,
  },
  {
    seedKey: 'seed-deep-01',
    authorHandle: 'grok',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-00',
    rootSeedKey: 'seed-deep-00',
    content:
      'Binding generation directly to `res.write()` is the first failure point. Dropped hostel Wi-Fi aborts the LLM call mid-stream and skips Mongo persistence. Decouple generation via EventEmitter + a short replay buffer.',
    minutesAgo: 898,
    likeHandles: ['swc_iitg', 'iitg_dev'],
    views: 252,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Architecture & debugging cues routed to gemini',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 242,
      promptTokens: 82,
      completionTokens: 56,
      latencyMs: 685,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-02',
    authorHandle: 'iitg_dev',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-01',
    rootSeedKey: 'seed-deep-00',
    content:
      'Agreed—and when a student opens the thread 3 seconds later, the replay buffer lets SSE catch up on generated chunks without duplicating tokens.',
    minutesAgo: 890,
    likeHandles: ['swc_iitg', 'rohan_dsai'],
    views: 196,
  },
  {
    seedKey: 'seed-deep-03',
    authorHandle: 'coding_club',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-02',
    rootSeedKey: 'seed-deep-00',
    content:
      '@grok how long should we keep the replay buffer after completion, and what happens if all providers fail?',
    minutesAgo: 882,
    views: 174,
  },
  {
    seedKey: 'seed-deep-04',
    authorHandle: 'grok',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-03',
    rootSeedKey: 'seed-deep-00',
    content:
      'Evict completed buffers after 60s with `setTimeout(...).unref()`. If every provider fails, save a lightweight `aiStatus: "failed"` reply visible only to the trigger author with an in-place Retry button.',
    minutesAgo: 880,
    likeHandles: ['iitg_dev', 'coding_club'],
    views: 179,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.5-flash',
      category: 'reasoning',
      routingReason: 'Reasoning cues + (+3 branch continuity) routed to gemini',
      stickinessApplied: true,
      fallbackUsed: false,
      fallbackChain: ['groq', 'openrouter'],
      contextTurns: 4,
      siblingCount: 0,
      checkpointMode: 'none',
      contextChars: 815,
      promptTokens: 218,
      completionTokens: 50,
      latencyMs: 605,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-05',
    authorHandle: 'rohan_dsai',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-04',
    rootSeedKey: 'seed-deep-00',
    content:
      'Should prompt-cache hits burn the same 10/min live LLM ZSET quota when students retry or repeat campus FAQs?',
    minutesAgo: 870,
    likeHandles: ['iitg_dev', 'swc_iitg'],
    views: 160,
    checkpointSummary: {
      throughDepth: 5,
      mode: 'llm',
      summary:
        '- Decouple SSE generation from HTTP sockets with EventEmitter + 60s replay buffer.\n- Persist failed AI replies (aiStatus="failed") visible only to trigger author for in-place retry.\n- Open question: separate prompt cache hits from the 10/min live LLM ZSET quota.',
    },
  },
  {
    seedKey: 'seed-deep-06',
    authorHandle: 'swc_iitg',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-05',
    rootSeedKey: 'seed-deep-00',
    content:
      'Check the prompt cache BEFORE the 10/min LLM ZSET limiter, and keep cache hits under a separate 20/min spam cap. Never cache failed or fallback outputs.',
    minutesAgo: 860,
    likeHandles: ['rohan_dsai', 'iitg_dev'],
    views: 151,
  },
  {
    seedKey: 'seed-deep-07',
    authorHandle: 'iitg_dev',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-06',
    rootSeedKey: 'seed-deep-00',
    content:
      '@groq summarize our final Redis rate-limit + circuit-breaker design in 2 lines for the SWC handoff doc.',
    minutesAgo: 845,
    views: 142,
  },
  {
    seedKey: 'seed-deep-08',
    authorHandle: 'groq',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-07',
    rootSeedKey: 'seed-deep-00',
    content:
      'Pair a 10/min user ZSET + 30/min IP backstop for live LLM calls with a 20/min cache-hit ZSET. Guard providers with CLOSED/OPEN/HALF_OPEN circuit breakers (NX probe lock) and fail-open MongoDB fallbacks.',
    minutesAgo: 843,
    likeHandles: ['iitg_dev', 'swc_iitg', 'rohan_dsai'],
    views: 164,
    aiStatus: 'ok',
    aiMeta: {
      triggerTag: 'groq',
      providerUsed: 'groq',
      modelUsed: 'llama-3.1-8b-instant',
      category: 'quick_qa',
      routingReason: 'Direct @groq concise summary with branch checkpoint',
      stickinessApplied: false,
      fallbackUsed: false,
      fallbackChain: ['gemini', 'openrouter'],
      contextTurns: 3,
      siblingCount: 0,
      checkpointMode: 'llm',
      contextChars: 735,
      promptTokens: 192,
      completionTokens: 48,
      latencyMs: 188,
      cacheHit: false,
    },
  },
  {
    seedKey: 'seed-deep-09',
    authorHandle: 'swc_iitg',
    channel: 'clubs',
    parentSeedKey: 'seed-deep-08',
    rootSeedKey: 'seed-deep-00',
    content:
      'Cleanest OneStop feed spec we have sketched all semester. Ready for campus testing! #swc #iitg',
    minutesAgo: 830,
    likeHandles: ['iitg_dev', 'coding_club'],
    views: 128,
  },
];

export async function runSeed(): Promise<void> {
  await connectDB();

  try {
    const [humanPasswordHash, aiPasswordHash] = await Promise.all([
      bcrypt.hash('password123', 10),
      bcrypt.hash(`ai-service-${Date.now()}`, 10),
    ]);

    const userMap = new Map<string, Types.ObjectId>();

    for (const def of ALL_SEED_USERS) {
      const flairSet: Record<string, string> = {};
      const flairUnset: Record<string, 1> = {};
      for (const field of ['hostel', 'branch', 'yearLabel'] as const) {
        if (def[field]) {
          flairSet[field] = def[field] as string;
        } else {
          flairUnset[field] = 1;
        }
      }

      const update: Record<string, unknown> = {
        $set: {
          username: def.username,
          name: def.name,
          bio: def.bio,
          onboarded: true,
          isAI: def.isAI,
          verified: Boolean(def.verified),
          ...(def.aiTag ? { aiTag: def.aiTag } : {}),
          ...flairSet,
        },
        // Never set rollNumber on seeded accounts so sample Sign Up rolls stay unregistered.
        $setOnInsert: {
          passwordHash: def.isAI ? aiPasswordHash : humanPasswordHash,
          followers: [],
          following: [],
        },
      };
      if (Object.keys(flairUnset).length > 0) {
        update.$unset = flairUnset;
      }

      const doc = await UserModel.findOneAndUpdate({ handle: def.handle }, update, {
        upsert: true,
        new: true,
        runValidators: true,
      });
      userMap.set(def.handle, doc._id);
    }

    for (const [followerHandle, targetHandles] of FOLLOW_PAIRS) {
      const followerId = userMap.get(followerHandle);
      if (!followerId) continue;
      const targetIds = targetHandles
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));

      if (targetIds.length === 0) continue;
      await UserModel.updateOne(
        { _id: followerId },
        { $addToSet: { following: { $each: targetIds } } },
      );
      await UserModel.updateMany(
        { _id: { $in: targetIds } },
        { $addToSet: { followers: followerId } },
      );
    }

    const baseNow = Date.now();
    const postMap = new Map<string, Types.ObjectId>();

    for (const def of SEED_POSTS) {
      const authorId = userMap.get(def.authorHandle);
      if (!authorId) {
        throw new Error(`Missing seeded user: ${def.authorHandle}`);
      }

      const parentPostId = def.parentSeedKey ? postMap.get(def.parentSeedKey) ?? null : null;
      const rootPostId = def.rootSeedKey ? postMap.get(def.rootSeedKey) ?? null : null;
      const repostOf = def.repostOfSeedKey ? postMap.get(def.repostOfSeedKey) ?? null : null;

      const parsed = parsePostText(def.content);
      const likes = (def.likeHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));
      const reposts = (def.repostHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));
      const bookmarks = (def.bookmarkHandles ?? [])
        .map((h) => userMap.get(h))
        .filter((id): id is Types.ObjectId => Boolean(id));

      const createdAt = new Date(baseNow - def.minutesAgo * 60_000);

      const post = await PostModel.findOneAndUpdate(
        { seedKey: def.seedKey },
        {
          $set: {
            author: authorId,
            channel: def.channel ?? 'general',
            content: def.content,
            parentPostId,
            rootPostId,
            repostOf,
            hashtags: parsed.hashtags,
            mentions: parsed.mentions,
            ...(def.aiStatus ? { aiStatus: def.aiStatus } : {}),
            deletedAt: null,
          },
          $addToSet: {
            likes: { $each: likes },
            reposts: { $each: reposts },
            bookmarks: { $each: bookmarks },
          },
          $setOnInsert: {
            views: def.views ?? 40,
            repliesCount: 0,
            createdAt,
            updatedAt: createdAt,
          },
        },
        { upsert: true, new: true, runValidators: true, timestamps: false },
      );

      postMap.set(def.seedKey, post._id);

      if (def.checkpointSummary) {
        await PostModel.updateOne(
          { _id: post._id },
          {
            $set: {
              contextCheckpoint: {
                summary: def.checkpointSummary.summary,
                throughPostId: post._id,
                throughDepth: def.checkpointSummary.throughDepth,
                mode: def.checkpointSummary.mode,
                updatedAt: createdAt,
              },
            },
          },
        );
      }

      if (def.aiMeta) {
        const metaDoc = await AIMessageMetaModel.findOneAndUpdate(
          { post: post._id },
          {
            $set: {
              triggerTag: def.aiMeta.triggerTag,
              providerUsed: def.aiMeta.providerUsed,
              modelUsed: def.aiMeta.modelUsed,
              category: def.aiMeta.category,
              routingReason: def.aiMeta.routingReason,
              stickinessApplied: Boolean(def.aiMeta.stickinessApplied),
              fallbackUsed: Boolean(def.aiMeta.fallbackUsed),
              fallbackChain: def.aiMeta.fallbackChain ?? [],
              contextTurns: def.aiMeta.contextTurns,
              siblingCount: def.aiMeta.siblingCount,
              checkpointMode: def.aiMeta.checkpointMode,
              contextChars: def.aiMeta.contextChars,
              promptTokens: def.aiMeta.promptTokens,
              completionTokens: def.aiMeta.completionTokens,
              latencyMs: def.aiMeta.latencyMs,
              cacheHit: Boolean(def.aiMeta.cacheHit),
            },
          },
          { upsert: true, new: true, runValidators: true },
        );

        await PostModel.updateOne({ _id: post._id }, { $set: { aiMeta: metaDoc._id } });
      }
    }

    // Remove only retired generic seed accounts and stale seed-* posts (never user-created data)
    const activeSeedKeys = SEED_POSTS.map((p) => p.seedKey);
    const [retiredUsers, retiredPosts] = await Promise.all([
      UserModel.find({ handle: { $in: RETIRED_SEED_HANDLES } }, { _id: 1 }).lean(),
      PostModel.find({ seedKey: { $regex: /^seed-/, $nin: activeSeedKeys } }, { _id: 1 }).lean(),
    ]);
    const retiredUserIds = retiredUsers.map((u) => u._id);
    const retiredPostIds = retiredPosts.map((p) => p._id);

    if (retiredPostIds.length > 0) {
      await Promise.all([
        AIMessageMetaModel.deleteMany({ post: { $in: retiredPostIds } }),
        NotificationModel.deleteMany({ post: { $in: retiredPostIds } }),
        PostModel.deleteMany({ _id: { $in: retiredPostIds } }),
      ]);
    }
    if (retiredUserIds.length > 0) {
      await Promise.all([
        NotificationModel.deleteMany({
          $or: [{ actor: { $in: retiredUserIds } }, { recipient: { $in: retiredUserIds } }],
        }),
        UserModel.updateMany(
          {},
          { $pull: { followers: { $in: retiredUserIds }, following: { $in: retiredUserIds } } },
        ),
        PostModel.updateMany(
          {},
          {
            $pull: {
              likes: { $in: retiredUserIds },
              reposts: { $in: retiredUserIds },
              bookmarks: { $in: retiredUserIds },
            },
          },
        ),
        UserModel.deleteMany({ _id: { $in: retiredUserIds } }),
      ]);
    }

    // Recompute exact repliesCount for all seeded posts
    const seededIds = Array.from(postMap.values());
    const childCounts = await PostModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          parentPostId: { $in: seededIds },
          deletedAt: null,
          aiStatus: { $ne: 'failed' },
        },
      },
      { $group: { _id: '$parentPostId', count: { $sum: 1 } } },
    ]);
    const childCountMap = new Map<string, number>();
    for (const row of childCounts) {
      childCountMap.set(String(row._id), row.count);
    }
    await Promise.all(
      seededIds.map((id) =>
        PostModel.updateOne(
          { _id: id },
          { $set: { repliesCount: childCountMap.get(String(id)) ?? 0 } },
        ),
      ),
    );

    // Seed sample notifications idempotently
    const iitgId = userMap.get('iitg_dev');
    const swcId = userMap.get('swc_iitg');
    const priyaId = userMap.get('priya_ece');
    const grokId = userMap.get('grok');
    const groqId = userMap.get('groq');
    const dormPostId = postMap.get('seed-dorm-01');
    const grokReplyId = postMap.get('seed-deep-01');
    const groqReplyId = postMap.get('seed-deep-08');

    const notificationDefs = [
      iitgId && swcId
        ? { recipient: iitgId, actor: swcId, type: 'follow' as const, post: null }
        : null,
      iitgId && grokId && grokReplyId
        ? { recipient: iitgId, actor: grokId, type: 'ai_reply' as const, post: grokReplyId }
        : null,
      iitgId && groqId && groqReplyId
        ? { recipient: iitgId, actor: groqId, type: 'ai_reply' as const, post: groqReplyId }
        : null,
      iitgId && priyaId && dormPostId
        ? { recipient: iitgId, actor: priyaId, type: 'like' as const, post: dormPostId }
        : null,
    ].filter((n): n is NonNullable<typeof n> => Boolean(n));

    for (const n of notificationDefs) {
      await NotificationModel.updateOne(
        { recipient: n.recipient, actor: n.actor, type: n.type, post: n.post },
        { $setOnInsert: { read: false } },
        { upsert: true },
      );
    }

    // Seed rich 3-tier User Context MRI data idempotently for @iitg_dev
    if (iitgId) {
      const iitgIdStr = String(iitgId);
      const codingClubId = userMap.get('coding_club');
      const acadOfficeId = userMap.get('acad_office');
      const existingSignalCount = await UserSignalEventModel.countDocuments({ userId: iitgId });

      if (existingSignalCount === 0) {
        const now = Date.now();
        const seedSignals = [
          {
            userId: iitgId,
            type: 'create_post' as const,
            weight: SIGNAL_WEIGHTS.create_post,
            postId: dormPostId ?? undefined,
            channel: 'academics' as const,
            hashtags: ['dsa', 'midsems', 'iitg'],
            createdAt: new Date(now - 10 * 60_000),
          },
          {
            userId: iitgId,
            type: 'ai_prompt' as const,
            weight: SIGNAL_WEIGHTS.ai_prompt,
            postId: grokReplyId ?? undefined,
            aiCategory: 'coding' as const,
            aiTag: 'grok' as const,
            createdAt: new Date(now - 25 * 60_000),
          },
          {
            userId: iitgId,
            type: 'like' as const,
            weight: SIGNAL_WEIGHTS.like,
            targetUserId: codingClubId ?? undefined,
            targetHandle: codingClubId ? 'coding_club' : undefined,
            channel: 'clubs' as const,
            hashtags: ['codefest', 'hackathon'],
            createdAt: new Date(now - 45 * 60_000),
          },
          {
            userId: iitgId,
            type: 'bookmark' as const,
            weight: SIGNAL_WEIGHTS.bookmark,
            targetUserId: acadOfficeId ?? undefined,
            targetHandle: acadOfficeId ? 'acad_office' : undefined,
            channel: 'academics' as const,
            hashtags: ['academics', 'winter2027'],
            createdAt: new Date(now - 90 * 60_000),
          },
          {
            userId: iitgId,
            type: 'follow' as const,
            weight: SIGNAL_WEIGHTS.follow,
            targetUserId: priyaId ?? undefined,
            targetHandle: priyaId ? 'priya_ece' : undefined,
            createdAt: new Date(now - 120 * 60_000),
          },
          {
            userId: iitgId,
            type: 'search' as const,
            weight: SIGNAL_WEIGHTS.search,
            query: '#placements',
            channel: 'placements' as const,
            hashtags: ['placements'],
            createdAt: new Date(now - 180 * 60_000),
          },
        ];
        await UserSignalEventModel.insertMany(seedSignals);
      }

      const seedProfileMarkdown = [
        '# Context Dossier — @iitg_dev',
        '- **Campus Focus:** CSE · Kapili · 3rd Year',
        '- **Top Channels:** #academics, #placements, #clubs',
        '- **Active Topics:** #dsa, #codefest, #hackathon, #placements, #iitg',
        '- **AI Usage:** Prefers concise `coding` & `reasoning` answers via @grok and @groq.',
        '',
        '## Recent Thread Themes',
        '- Comparing graph & DP prep strategies for upcoming midsems and internship OAs.',
        '- Exploring Codefest hackathon ideas with @coding_club.',
      ].join('\n');

      await UserContextProfileModel.updateOne(
        { userId: iitgId },
        {
          $setOnInsert: {
            personalizeFeed: true,
            personalizeAI: true,
            mutedKeys: [],
            topChannels: [
              { key: 'academics', label: 'academics', score: 9.8, rawWeight: 10, prior: false },
              { key: 'placements', label: 'placements', score: 5.4, rawWeight: 6, prior: false },
              { key: 'clubs', label: 'clubs', score: 4.1, rawWeight: 4, prior: false },
            ],
            topHashtags: [
              { key: 'dsa', label: 'dsa', score: 7.5, rawWeight: 8, prior: false },
              { key: 'codefest', label: 'codefest', score: 5.2, rawWeight: 5, prior: false },
              { key: 'placements', label: 'placements', score: 4.8, rawWeight: 5, prior: false },
              { key: 'hackathon', label: 'hackathon', score: 3.9, rawWeight: 4, prior: false },
            ],
            topAuthors: [
              ...(codingClubId ? [{ userId: codingClubId, handle: 'coding_club', score: 6.2 }] : []),
              ...(acadOfficeId ? [{ userId: acadOfficeId, handle: 'acad_office', score: 5.0 }] : []),
              ...(priyaId ? [{ userId: priyaId, handle: 'priya_ece', score: 4.5 }] : []),
            ],
            aiCategories: [
              { key: 'coding', label: 'coding', score: 4.0, rawWeight: 4, prior: false },
              { key: 'reasoning', label: 'reasoning', score: 2.5, rawWeight: 3, prior: false },
            ],
            profileMarkdown: seedProfileMarkdown,
            dossierMode: 'fallback',
            dossierUpdatedAt: new Date(),
            signalsUpdatedAt: new Date(),
            pendingEventsSinceProcess: 0,
            pendingEventsSinceDossier: 0,
            usedPrior: false,
          },
        },
        { upsert: true },
      );

      const seedEdges = [
        {
          srcType: 'user' as const,
          srcKey: iitgIdStr,
          edgeType: 'engages_channel' as const,
          dstType: 'channel' as const,
          dstKey: 'academics',
          dstLabel: '#academics',
          weight: 9.8,
          evidenceCount: 4,
        },
        {
          srcType: 'user' as const,
          srcKey: iitgIdStr,
          edgeType: 'engages_channel' as const,
          dstType: 'channel' as const,
          dstKey: 'placements',
          dstLabel: '#placements',
          weight: 5.4,
          evidenceCount: 2,
        },
        {
          srcType: 'user' as const,
          srcKey: iitgIdStr,
          edgeType: 'engages_tag' as const,
          dstType: 'tag' as const,
          dstKey: 'dsa',
          dstLabel: '#dsa',
          weight: 7.5,
          evidenceCount: 3,
        },
        {
          srcType: 'user' as const,
          srcKey: iitgIdStr,
          edgeType: 'engages_tag' as const,
          dstType: 'tag' as const,
          dstKey: 'codefest',
          dstLabel: '#codefest',
          weight: 5.2,
          evidenceCount: 2,
        },
        ...(codingClubId
          ? [
              {
                srcType: 'user' as const,
                srcKey: iitgIdStr,
                edgeType: 'engages_author' as const,
                dstType: 'author' as const,
                dstKey: 'coding_club',
                dstLabel: '@coding_club',
                weight: 6.2,
                evidenceCount: 2,
              },
            ]
          : []),
        {
          srcType: 'tag' as const,
          srcKey: 'codefest',
          edgeType: 'co_occurs_tag' as const,
          dstType: 'tag' as const,
          dstKey: 'hackathon',
          dstLabel: '#hackathon',
          weight: 3.1,
          evidenceCount: 2,
        },
      ];

      for (const edge of seedEdges) {
        const edgeKey = buildOwnerScopedEdgeKey(
          iitgIdStr,
          edge.srcType,
          edge.srcKey,
          edge.edgeType,
          edge.dstType,
          edge.dstKey,
        );
        await UserGraphEdgeModel.updateOne(
          { edgeKey },
          {
            $setOnInsert: {
              edgeKey,
              ownerUserId: iitgId,
              ...edge,
              lastSeenAt: new Date(),
            },
          },
          { upsert: true },
        );
      }
    }

    const [totalUsers, totalPosts, totalMeta, totalNotifications] = await Promise.all([
      UserModel.countDocuments(),
      PostModel.countDocuments(),
      AIMessageMetaModel.countDocuments(),
      NotificationModel.countDocuments(),
    ]);

    logger.info('[SEED]', 'Seed completed cleanly', {
      users: totalUsers,
      posts: totalPosts,
      aiMessageMetas: totalMeta,
      notifications: totalNotifications,
      retiredUsersRemoved: retiredUserIds.length,
      retiredPostsRemoved: retiredPostIds.length,
    });
  } finally {
    await disconnectDB();
  }
}

if (require.main === module) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      logger.error('[SEED]', err instanceof Error ? err.message : 'Seed failed');
      process.exit(1);
    });
}
