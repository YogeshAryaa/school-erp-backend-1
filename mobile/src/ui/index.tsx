import React from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Switch, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ApiError } from '../api/client';
import type { Tone } from '../lib/format';
import { radius, space, toneColors, useTheme } from './theme';

export { useTheme } from './theme';
export { useAsync, errorMessage } from '../lib/useAsync';

/* ---------- Layout ---------- */

type ScreenProps = {
  children: React.ReactNode;
  scroll?: boolean;
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  padded?: boolean;
  keyboard?: boolean;
};

export function Screen({ children, scroll = true, onRefresh, refreshing = false, padded = true, keyboard = false }: ScreenProps) {
  const { c } = useTheme();
  const pad = padded ? { padding: space.lg, paddingBottom: space.xxl * 2 } : undefined;
  const body = scroll ? (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={pad}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={() => { void onRefresh(); }} tintColor={c.primary} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1, backgroundColor: c.bg }, pad]}>{children}</View>
  );
  return keyboard ? <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>{body}</KeyboardAvoidingView> : body;
}

export function Card({ children, onPress, style }: { children: React.ReactNode; onPress?: () => void; style?: any }) {
  const { c } = useTheme();
  const base: any = { backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: space.lg, marginBottom: space.md };
  if (onPress) return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }: { pressed: boolean }) => [base, style, pressed && { opacity: 0.85 }]}>{children}</Pressable>;
  return <View style={[base, style]}>{children}</View>;
}

export function Spacer({ h = space.md }: { h?: number }) { return <View style={{ height: h }} />; }

/* ---------- Text ---------- */

type TextVariant = 'title' | 'h2' | 'body' | 'caption' | 'label';
export function T({ children, variant = 'body', tone, style, numberOfLines, bold }: {
  children?: React.ReactNode; variant?: TextVariant; tone?: Tone | 'muted' | 'primary'; style?: any; numberOfLines?: number; bold?: boolean;
}) {
  const { c } = useTheme();
  const size = { title: 22, h2: 17, body: 15, caption: 12.5, label: 12.5 }[variant];
  const weight = variant === 'title' ? '700' : variant === 'h2' ? '600' : variant === 'label' ? '600' : bold ? '600' : '400';
  let color = c.ink;
  if (variant === 'caption' || variant === 'label' || tone === 'muted') color = c.muted;
  if (tone === 'primary') color = c.primary;
  else if (tone && tone !== 'muted') color = toneColors(c, tone).fg;
  return <Text numberOfLines={numberOfLines} style={[{ fontSize: size, fontWeight: weight as any, color }, variant === 'label' && { textTransform: 'uppercase', letterSpacing: 0.4 }, style]}>{children}</Text>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.lg, marginBottom: space.sm }}>
      <T variant="label">{children}</T>
      {right}
    </View>
  );
}

/* ---------- Controls ---------- */

type ButtonProps = {
  title: string; onPress: () => void; variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean; disabled?: boolean; icon?: string; style?: any; small?: boolean;
};
export function Button({ title, onPress, variant = 'primary', loading, disabled, icon, style, small }: ButtonProps) {
  const { c } = useTheme();
  const off = disabled || loading;
  const palette = {
    primary: { bg: c.primary, fg: c.primaryInk, border: c.primary },
    danger: { bg: c.danger, fg: '#FFFFFF', border: c.danger },
    secondary: { bg: c.surface, fg: c.primary, border: c.primary },
    ghost: { bg: 'transparent', fg: c.primary, border: 'transparent' },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }: { pressed: boolean }) => [{
        backgroundColor: palette.bg, borderColor: palette.border, borderWidth: 1.5, borderRadius: radius.md,
        paddingVertical: small ? 8 : 13, paddingHorizontal: small ? 12 : 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row',
        opacity: off ? 0.5 : pressed ? 0.85 : 1,
      }, style]}
    >
      {loading ? <ActivityIndicator color={palette.fg} /> : (
        <>
          {icon ? <Ionicons name={icon as any} size={small ? 16 : 18} color={palette.fg} style={{ marginRight: 8 }} /> : null}
          <Text style={{ color: palette.fg, fontWeight: '600', fontSize: small ? 13.5 : 15.5 }}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Badge({ text, tone = 'neutral' }: { text: string; tone?: Tone }) {
  const { c } = useTheme();
  const t = toneColors(c, tone);
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' }}>
      <Text style={{ color: t.fg, fontSize: 12, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress?: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: !!selected }} onPress={onPress}
      style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, marginRight: 8, marginBottom: 8, borderWidth: 1, borderColor: selected ? c.primary : c.line, backgroundColor: selected ? c.primarySoft : c.surface }}
    >
      <Text style={{ color: selected ? c.primary : c.ink, fontWeight: selected ? '700' : '500', fontSize: 13.5 }}>{label}</Text>
    </Pressable>
  );
}

export function ChipRow({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{children}</View>;
}

type TextFieldProps = {
  label?: string; value: string; onChangeText: (v: string) => void; error?: string; help?: string; placeholder?: string; required?: boolean;
  multiline?: boolean; secure?: boolean; keyboardType?: 'default' | 'email-address' | 'numeric' | 'phone-pad' | 'decimal-pad' | 'numbers-and-punctuation'; autoCapitalize?: 'none' | 'sentences' | 'words';
  maxLength?: number; editable?: boolean;
};
export function TextField({ label, value, onChangeText, error, help, placeholder, required, multiline, secure, keyboardType, autoCapitalize, maxLength, editable = true }: TextFieldProps) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: space.md }}>
      {label ? <Text style={{ color: c.ink, fontWeight: '600', marginBottom: 6, fontSize: 13.5 }}>{label}{required ? <Text style={{ color: c.danger }}> *</Text> : null}</Text> : null}
      <TextInput
        value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={c.muted} editable={editable}
        multiline={multiline} secureTextEntry={secure} keyboardType={keyboardType} autoCapitalize={autoCapitalize ?? (keyboardType === 'email-address' || secure ? 'none' : 'sentences')} autoCorrect={false} maxLength={maxLength}
        style={{
          borderWidth: 1, borderColor: error ? c.danger : c.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: multiline ? 10 : 11,
          color: c.ink, backgroundColor: editable ? c.surface : c.surfaceAlt, fontSize: 15.5, minHeight: multiline ? 88 : undefined, textAlignVertical: multiline ? 'top' : 'center',
        }}
      />
      {error ? <Text style={{ color: c.danger, marginTop: 4, fontSize: 12.5 }}>{error}</Text> : help ? <Text style={{ color: c.muted, marginTop: 4, fontSize: 12.5 }}>{help}</Text> : null}
    </View>
  );
}

export function SwitchRow({ label, value, onValueChange, help }: { label: string; value: boolean; onValueChange: (v: boolean) => void; help?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: space.md, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ color: c.ink, fontWeight: '600', fontSize: 14.5 }}>{label}</Text>
        {help ? <Text style={{ color: c.muted, fontSize: 12.5, marginTop: 2 }}>{help}</Text> : null}
      </View>
      <Switch value={value} onValueChange={onValueChange} trackColor={{ true: c.primary, false: c.line }} />
    </View>
  );
}

/* ---------- Data display ---------- */

export function KeyValue({ label, value, last }: { label: string; value?: React.ReactNode; last?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 9, borderBottomWidth: last ? 0 : 1, borderBottomColor: c.line }}>
      <Text style={{ flex: 2, color: c.muted, fontSize: 13.5 }}>{label}</Text>
      <View style={{ flex: 3, alignItems: 'flex-end' }}>
        {typeof value === 'string' || typeof value === 'number' ? <Text style={{ color: c.ink, fontSize: 14.5, textAlign: 'right' }}>{value}</Text> : (value ?? <Text style={{ color: c.muted }}>—</Text>)}
      </View>
    </View>
  );
}

type ListItemProps = {
  title: string; subtitle?: string; meta?: string; badge?: { text: string; tone?: Tone }; amount?: string; onPress?: () => void; icon?: string; right?: React.ReactNode;
};
export function ListItem({ title, subtitle, meta, badge, amount, onPress, icon, right }: ListItemProps) {
  const { c } = useTheme();
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {icon ? (
        <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
          <Ionicons name={icon as any} size={19} color={c.primary} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ color: c.ink, fontWeight: '600', fontSize: 15.5 }}>{title}</Text>
        {subtitle ? <Text numberOfLines={2} style={{ color: c.muted, fontSize: 13.5, marginTop: 2 }}>{subtitle}</Text> : null}
        {meta ? <Text numberOfLines={1} style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>{meta}</Text> : null}
        {badge ? <View style={{ marginTop: 6 }}><Badge text={badge.text} tone={badge.tone} /></View> : null}
      </View>
      {amount ? <Text style={{ color: c.ink, fontWeight: '700', marginLeft: 8, fontSize: 15 }}>{amount}</Text> : null}
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={c.muted} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  return <Card onPress={onPress} style={{ paddingVertical: space.md }}>{content}</Card>;
}

export function Stat({ label, value, tone }: { label: string; value: string; tone?: Tone }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 140, backgroundColor: c.surface, borderRadius: radius.md, borderWidth: 1, borderColor: c.line, padding: space.md, marginRight: space.sm, marginBottom: space.sm }}>
      <Text style={{ color: c.muted, fontSize: 12.5 }}>{label}</Text>
      <Text style={{ color: tone ? toneColors(c, tone).fg : c.ink, fontSize: 21, fontWeight: '700', marginTop: 4 }}>{value}</Text>
    </View>
  );
}

export function StatGrid({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{children}</View>;
}

/* ---------- States ---------- */

export function Loading({ label }: { label?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: space.xxl, alignItems: 'center' }}>
      <ActivityIndicator color={c.primary} />
      {label ? <Text style={{ color: c.muted, marginTop: 8 }}>{label}</Text> : null}
    </View>
  );
}

export function EmptyState({ title, message, icon = 'file-tray-outline', action }: { title: string; message?: string; icon?: string; action?: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: space.xl, alignItems: 'center' }}>
      <Ionicons name={icon as any} size={38} color={c.muted} />
      <Text style={{ color: c.ink, fontWeight: '600', fontSize: 16, marginTop: 10, textAlign: 'center' }}>{title}</Text>
      {message ? <Text style={{ color: c.muted, marginTop: 4, textAlign: 'center' }}>{message}</Text> : null}
      {action ? <View style={{ marginTop: 14 }}>{action}</View> : null}
    </View>
  );
}

/** Shows an API/network error with the request id (for "contact support") and an optional retry. */
export function ErrorBanner({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { c } = useTheme();
  const e = error as Partial<ApiError> & Error;
  return (
    <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space.md, marginBottom: space.md }}>
      <Text style={{ color: c.danger, fontWeight: '700' }}>{e?.status === 403 ? 'Not allowed' : e?.status === 0 ? 'Connection problem' : 'Something went wrong'}</Text>
      <Text style={{ color: c.ink, marginTop: 4 }}>{e?.message ?? 'Unexpected error.'}</Text>
      {e?.requestId ? <Text style={{ color: c.muted, marginTop: 4, fontSize: 11.5 }}>Reference: {e.requestId}</Text> : null}
      {onRetry ? <View style={{ marginTop: 10, alignSelf: 'flex-start' }}><Button title="Try again" variant="secondary" small onPress={onRetry} /></View> : null}
    </View>
  );
}

/* ---------- Dialogs ---------- */

export const alertError = (e: unknown, title = 'Could not complete') => Alert.alert(title, (e as Error)?.message ?? 'Something went wrong.');
export const alertInfo = (title: string, message?: string) => Alert.alert(title, message);

/** Resolves true when the user confirms. */
export const confirmAsync = (title: string, message?: string, confirmLabel = 'Confirm', destructive = false): Promise<boolean> =>
  new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: confirmLabel, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
