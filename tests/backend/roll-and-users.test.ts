import { describe, expect, it } from 'vitest';
import {
  SAMPLE_SIGNUP_ROLLS,
  SEEDED_ROLL_DIRECTORY,
  lookupRollProfile,
} from '../../backend/src/data/rollDirectory';
import { serializeUser, serializeUserSummary } from '../../backend/src/utils/serialize';

describe('rollDirectory & user serialization', () => {
  it('returns exact match for seeded directory entries', () => {
    const sample = Object.keys(SEEDED_ROLL_DIRECTORY)[0];
    const result = lookupRollProfile(sample.toLowerCase());
    expect(result.matched).toBe(true);
    expect(result.rollNumber).toBe(sample.toUpperCase());
    expect(result.name).toBe(SEEDED_ROLL_DIRECTORY[sample].name);
    expect(result.hostel).toBe(SEEDED_ROLL_DIRECTORY[sample].hostel);
    expect(result.branch).toBe(SEEDED_ROLL_DIRECTORY[sample].branch);
  });

  it('returns deterministic placeholder for arbitrary roll numbers and infers IITG branch/year', () => {
    const first = lookupRollProfile('240121099');
    const second = lookupRollProfile('240121099');
    expect(first).toEqual(second);
    expect(first.matched).toBe(false);
    expect(first.branch).toBe('DS&AI');
    expect(first.yearLabel).toBe('2nd Year');
    expect(first.name.length).toBeGreaterThan(2);

    const cse = lookupRollProfile('230101888');
    expect(cse.branch).toBe('CSE');
    expect(cse.yearLabel).toBe('3rd Year');

    const ece = lookupRollProfile('220102777');
    expect(ece.branch).toBe('ECE');
    expect(ece.yearLabel).toBe('4th Year');

    expect(SAMPLE_SIGNUP_ROLLS.length).toBeGreaterThanOrEqual(2);
    for (const roll of SAMPLE_SIGNUP_ROLLS) {
      expect(lookupRollProfile(roll).matched).toBe(true);
    }
  });

  it('exposes rollNumber only when includeSelfFields is true and never leaks passwordHash', () => {
    const doc = {
      _id: 'u1',
      handle: 'aarav_k',
      username: 'aarav',
      name: 'Aarav',
      bio: 'Hello',
      onboarded: true,
      isAI: false,
      verified: true,
      rollNumber: '230101042',
      passwordHash: '$2a$10$secret',
      hostel: 'Kapili',
      branch: 'CSE',
      yearLabel: '3rd Year',
      followers: [],
      following: [],
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    };

    const publicDto = serializeUser(doc, 'other', 3);
    expect(publicDto.rollNumber).toBeUndefined();
    expect('rollNumber' in publicDto).toBe(false);
    expect('passwordHash' in publicDto).toBe(false);
    expect(publicDto.verified).toBe(true);
    expect(publicDto.flair).toEqual({ hostel: 'Kapili', branch: 'CSE', yearLabel: '3rd Year' });

    const selfDto = serializeUser(doc, 'u1', 3, true);
    expect(selfDto.rollNumber).toBe('230101042');
    expect('passwordHash' in selfDto).toBe(false);

    const summary = serializeUserSummary(doc);
    expect('rollNumber' in summary).toBe(false);
    expect(summary.verified).toBe(true);
    expect(summary.flair).toEqual({ hostel: 'Kapili', branch: 'CSE', yearLabel: '3rd Year' });
  });

  it('omits flair and verified when unset', () => {
    const doc = {
      _id: 'ai1',
      handle: 'grok',
      username: 'grok',
      name: 'Grok',
      isAI: true,
      aiTag: 'grok' as const,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
    };
    const dto = serializeUser(doc);
    expect(dto.flair).toBeUndefined();
    expect(dto.verified).toBeUndefined();
  });
});
