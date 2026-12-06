/** Allowed parent type per location type (null = may be a root). */
export const PARENT_RULES = { campus: [null], building: [null, 'campus'], floor: ['building'], room: ['floor', 'building'] };
export const isValidParent = (type, parentType) => PARENT_RULES[type]?.includes(parentType ?? null) ?? false;
