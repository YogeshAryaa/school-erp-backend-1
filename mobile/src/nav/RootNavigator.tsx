import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { DefaultTheme, DarkTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../auth/AuthContext';
import { DetailHost, FormHost, ModuleHost, ScreenHost } from '../engine/Hosts';
import { ForgotPasswordScreen, LoginScreen, ServerSettingsScreen } from '../screens/AuthScreens';
import { HomeScreen, ModulesScreen, NotificationsScreen } from '../screens/HomeScreens';
import { ProfileScreen } from '../screens/ProfileScreen';
import { useTheme } from '../ui';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const TAB_ICONS: Record<string, string> = { Home: 'home-outline', Modules: 'apps-outline', Alerts: 'notifications-outline', Profile: 'person-outline' };

function Tabs() {
  const { c } = useTheme();
  return (
    <Tab.Navigator screenOptions={({ route }: { route: { name: string } }) => ({
      headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.ink }, headerShadowVisible: false,
      tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.muted, tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line },
      tabBarIcon: ({ color, size }: { color: string; size: number }) => <Ionicons name={TAB_ICONS[route.name] as any} size={size} color={color} />,
    })}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="Modules" component={ModulesScreen} options={{ title: 'Modules' }} />
      <Tab.Screen name="Alerts" component={NotificationsScreen} options={{ title: 'Notifications' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    </Tab.Navigator>
  );
}

export function RootNavigator() {
  const { status } = useAuth();
  const { c, isDark } = useTheme();
  const theme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: { ...(isDark ? DarkTheme : DefaultTheme).colors, primary: c.primary, background: c.bg, card: c.surface, text: c.ink, border: c.line },
  };
  const header = { headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.ink }, headerTintColor: c.primary, headerShadowVisible: false };

  if (status === 'booting') {
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}><ActivityIndicator color={c.primary} /></View>;
  }
  return (
    <NavigationContainer theme={theme}>
      {status === 'signedOut' ? (
        <Stack.Navigator screenOptions={header}>
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Forgot" component={ForgotPasswordScreen} options={{ title: 'Forgot password' }} />
          <Stack.Screen name="Server" component={ServerSettingsScreen} options={{ title: 'Server' }} />
        </Stack.Navigator>
      ) : (
        <Stack.Navigator screenOptions={header}>
          <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="Module" component={ModuleHost} />
          <Stack.Screen name="Screen" component={ScreenHost} />
          <Stack.Screen name="Detail" component={DetailHost} options={{ title: 'Details' }} />
          <Stack.Screen name="Form" component={FormHost} options={{ presentation: 'modal' }} />
        </Stack.Navigator>
      )}
    </NavigationContainer>
  );
}
