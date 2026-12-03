import type { ModuleDef } from '../../engine/types';
import { assets, canteen, inventory, maintenance } from './facilities';
import { hr } from './hr';
import { library } from './library';
import { tasks } from './tasksDefs';

export const modules: ModuleDef[] = [hr, tasks, library, assets, maintenance, inventory, canteen];
