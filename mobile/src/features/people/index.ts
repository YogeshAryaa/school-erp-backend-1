import type { ModuleDef } from '../../engine/types';
import { admissions } from './admissions';
import { certificates, exitScreen, grievances, performance, recruitment, training } from './hrCases';
import { staff } from './staff';
import { students } from './students';

export const modules: ModuleDef[] = [students, admissions, { ...staff, screens: [...staff.screens, exitScreen] }, certificates, grievances, recruitment, performance, training];
