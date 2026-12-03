import type { ModuleDef } from '../../engine/types';
import { procurement } from './procurement';
import { accounting } from './accounting';

export const modules: ModuleDef[] = [accounting, procurement];
