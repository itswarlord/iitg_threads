import {
  type RollLookupDTO,
  STUDENT_BRANCHES,
  STUDENT_HOSTELS,
} from '@shared';

export interface RollDirectoryEntry {
  name: string;
  hostel: string;
  branch: string;
  yearLabel: string;
}

// Synthetic demo directory only — zero real student records.
export const SEEDED_ROLL_DIRECTORY: Record<string, RollDirectoryEntry> = {
  '230101042': { name: 'Kabir Mehta', hostel: 'Kapili', branch: 'CSE', yearLabel: '3rd Year' },
  '220102019': { name: 'Ananya Das', hostel: 'Subansiri', branch: 'ECE', yearLabel: '4th Year' },
  '240121011': { name: 'Devansh Rao', hostel: 'Brahmaputra', branch: 'DS&AI', yearLabel: '2nd Year' },
  '250101007': { name: 'Meera Iyer', hostel: 'Dhansiri', branch: 'CSE', yearLabel: '1st Year' },
  '230122031': { name: 'Vikram Joshi', hostel: 'Lohit', branch: 'MnC', yearLabel: '3rd Year' },
  '240103018': { name: 'Sanya Kulkarni', hostel: 'Disang', branch: 'ME', yearLabel: '2nd Year' },
  '220104025': { name: 'Arjun Sengupta', hostel: 'Umiam', branch: 'CE', yearLabel: '4th Year' },
  '230123014': { name: 'Neha Bansal', hostel: 'Subansiri', branch: 'EEE', yearLabel: '3rd Year' },
  '240107009': { name: 'Siddharth Nair', hostel: 'Barak', branch: 'CL', yearLabel: '2nd Year' },
  '230105022': { name: 'Tanvi Deshmukh', hostel: 'Dhansiri', branch: 'BT', yearLabel: '3rd Year' },
  '250108016': { name: 'Raghav Malhotra', hostel: 'Kameng', branch: 'EP', yearLabel: '1st Year' },
  '220101088': { name: 'Ishita Roy', hostel: 'Subansiri', branch: 'CSE', yearLabel: '4th Year' },
  '240106033': { name: 'Karan Patel', hostel: 'Manas', branch: 'CH', yearLabel: '2nd Year' },
  '230102054': { name: 'Aditi Menon', hostel: 'Disang', branch: 'ECE', yearLabel: '3rd Year' },
  '240101067': { name: 'Harshvardhan Singh', hostel: 'Dihing', branch: 'CSE', yearLabel: '2nd Year' },
  '250121045': { name: 'Ritika Verma', hostel: 'Siang', branch: 'DS&AI', yearLabel: '1st Year' },
};

// Seeded demo accounts omit rollNumber, so these samples are guaranteed unregistered.
export const SAMPLE_SIGNUP_ROLLS = ['230101042', '240121011', '220102019'] as const;

const FIRST_NAMES = [
  'Aarohi', 'Abhinav', 'Akash', 'Bhavna', 'Chirag', 'Diya', 'Gaurav', 'Kavya',
  'Mihir', 'Nandini', 'Nikhil', 'Pooja', 'Pranav', 'Rhea', 'Rohan', 'Shreya',
  'Tarun', 'Varun', 'Yash', 'Zoya',
];

const LAST_NAMES = [
  'Agarwal', 'Bhatt', 'Chatterjee', 'Desai', 'Dutta', 'Garg', 'Gowda', 'Gupta',
  'Jain', 'Kapoor', 'Khan', 'Mishra', 'Mohan', 'Narayanan', 'Pandey', 'Rao',
  'Reddy', 'Sharma', 'Sinha', 'Thakur',
];

const DEPT_CODE_TO_BRANCH: Record<string, (typeof STUDENT_BRANCHES)[number]> = {
  '01': 'CSE',
  '02': 'ECE',
  '03': 'ME',
  '04': 'CE',
  '05': 'BT',
  '06': 'CH',
  '07': 'CL',
  '08': 'EP',
  '21': 'DS&AI',
  '22': 'MnC',
  '23': 'EEE',
};

const YEAR_PREFIX_TO_LABEL: Record<string, string> = {
  '25': '1st Year',
  '24': '2nd Year',
  '23': '3rd Year',
  '22': '4th Year',
};

function stableHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function lookupRollProfile(rawRoll: string): RollLookupDTO {
  const rollNumber = rawRoll.trim().toUpperCase();
  const exact = SEEDED_ROLL_DIRECTORY[rollNumber];
  if (exact) {
    return {
      rollNumber,
      name: exact.name,
      hostel: exact.hostel,
      branch: exact.branch,
      yearLabel: exact.yearLabel,
      matched: true,
    };
  }

  const h = stableHash(rollNumber);
  const first = FIRST_NAMES[h % FIRST_NAMES.length];
  const last = LAST_NAMES[(h >>> 5) % LAST_NAMES.length];
  const hostel = STUDENT_HOSTELS[(h >>> 10) % STUDENT_HOSTELS.length];

  const yearPrefix = rollNumber.slice(0, 2);
  const deptCode = rollNumber.length >= 6 ? rollNumber.slice(4, 6) : '';

  return {
    rollNumber,
    name: `${first} ${last}`,
    hostel,
    branch: DEPT_CODE_TO_BRANCH[deptCode] ?? 'CSE',
    yearLabel: YEAR_PREFIX_TO_LABEL[yearPrefix] ?? '2nd Year',
    matched: false,
  };
}
