export const TRANSITIONS = { draft: ['scheduled', 'publishing', 'archived'], scheduled: ['draft', 'publishing', 'archived'], publishing: ['published'], published: ['archived'], archived: [] };
export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;
export const isEditable = (status) => ['draft', 'scheduled'].includes(status);
export const preview = (body, n = 140) => (body.length > n ? `${body.slice(0, n - 1).trimEnd()}…` : body);

/** Which kinds of recipients an audience needs. Class/section limits only narrow students and parents; staff groups are school-wide. */
export function audiencePlan({ groups, classIds = [], sectionIds = [] }) {
  return {
    students: groups.includes('students'), parents: groups.includes('parents'),
    byScope: sectionIds.length ? 'sections' : classIds.length ? 'classes' : 'school',
    teachers: groups.includes('teachers'), employees: groups.includes('employees'),
  };
}
