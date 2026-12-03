import { useNavigation } from '@react-navigation/native';

/**
 * Navigation helper for module definitions and custom screens. Screens are addressed by (moduleKey, screenId) so route
 * params stay serialisable; the engine looks the definition up in the registry at render time.
 */
export type Params = Record<string, string>;

export function useAppNav() {
  const nav: any = useNavigation();
  return {
    /** The module's menu of screens. */
    openModule: (moduleKey: string) => nav.navigate('Module', { moduleKey }),
    /** A resource list, report or custom screen of a module. `params` become ctx.params (e.g. { childId }). */
    openScreen: (moduleKey: string, screenId: string, params: Params = {}) => nav.navigate('Screen', { moduleKey, screenId, params }),
    /** A record's detail page (resource screens only). */
    openDetail: (moduleKey: string, screenId: string, id: string, params: Params = {}) => nav.navigate('Detail', { moduleKey, screenId, id, params }),
    /** The create form of a resource screen. */
    openCreate: (moduleKey: string, screenId: string, params: Params = {}) => nav.navigate('Form', { moduleKey, screenId, mode: 'create', params }),
    goBack: () => nav.goBack(),
    raw: nav,
  };
}
