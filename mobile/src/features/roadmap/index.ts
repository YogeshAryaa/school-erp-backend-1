import type { ModuleDef, PlaceholderScreen } from '../../engine/types';

/**
 * Areas the product plan calls for that the backend does not provide (per the gap analysis and the API's route list).
 * They are shown as clearly-labelled "Not available yet" cards and NEVER call an API or simulate a workflow.
 */
const gap = (id: string, title: string, icon: string, reason: string): PlaceholderScreen => ({ kind: 'placeholder', id, title, icon, reason, blurb: 'Not available yet' });

export const modules: ModuleDef[] = [{
  key: 'roadmap',
  title: 'Coming later',
  icon: 'time-outline',
  blurb: 'Planned areas that the school server does not support yet.',
  visible: (a) => a.hasModule('administration'),
  screens: [
    gap('hostel', 'Hostel & boarding', 'bed-outline', 'Room and bed allocation, resident attendance, outpass and mess billing are not part of the school server yet.'),
    gap('medical', 'Health office', 'medkit-outline', 'Clinic visits, medication records and medical alerts are not part of the school server yet. They will need tightly restricted access when added.'),
    gap('counselling', 'Counselling & support', 'heart-outline', 'Counselling appointments and confidential case notes are not part of the school server yet.'),
    gap('sports', 'Sports & clubs', 'football-outline', 'Teams, houses, events and achievements are not part of the school server yet.'),
    gap('alumni', 'Alumni', 'ribbon-outline', 'Alumni directory and engagement are not part of the school server yet.'),
    gap('multi-branch', 'Multi-branch administration', 'git-network-outline', 'The server manages one school at a time. Group-level reports and inter-school transfers are not available.'),
  ],
}];
