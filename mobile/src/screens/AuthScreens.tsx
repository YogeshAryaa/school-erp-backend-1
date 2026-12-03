import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { ApiError, api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { KEYS, storage } from '../lib/storage';
import { normalizeServerUrl, passwordProblem } from '../lib/validators';
import { Button, Card, ErrorBanner, Screen, T, TextField, alertInfo } from '../ui';

export function LoginScreen({ navigation }: { navigation: any }) {
  const { signIn, schoolCode, apiUrl } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(schoolCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  useEffect(() => { storage.get(KEYS.identifier).then((v) => { if (v) setIdentifier(v); }); }, []);
  useEffect(() => { setCode(schoolCode); }, [schoolCode]);

  const submit = async () => {
    if (!identifier.trim() || !password) { setError(new Error('Enter your email/username and password.')); return; }
    setBusy(true); setError(undefined);
    try { await signIn({ identifier, password, schoolCode: code }); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Screen keyboard>
      <View style={{ marginTop: 40, marginBottom: 24 }}>
        <T variant="title" style={{ fontSize: 30 }}>School ERP</T>
        <T tone="muted" style={{ marginTop: 4 }}>Sign in to continue</T>
      </View>
      {error ? <ErrorBanner error={error} /> : null}
      <TextField label="Email or username" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" keyboardType="email-address" />
      <TextField label="Password" value={password} onChangeText={setPassword} secure />
      <TextField label="School code" value={code} onChangeText={setCode} autoCapitalize="none" help="Ask your school if you are not sure. Leave blank if your school did not give you one." />
      <Button title="Sign in" onPress={submit} loading={busy} />
      <View style={{ marginTop: 12 }}><Button title="Forgot password?" variant="ghost" onPress={() => navigation.navigate('Forgot')} /></View>
      <View style={{ marginTop: 24 }}>
        <T variant="caption">Server: {apiUrl}</T>
        <Button title="Change server" variant="ghost" small onPress={() => navigation.navigate('Server')} />
      </View>
    </Screen>
  );
}

export function ForgotPasswordScreen({ navigation }: { navigation: any }) {
  const { schoolCode } = useAuth();
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState(schoolCode);
  const [token, setToken] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);

  const request = async () => {
    if (!identifier.trim()) { setError(new Error('Enter your email or username.')); return; }
    setBusy(true); setError(undefined);
    try {
      const body: Record<string, string> = { identifier: identifier.trim() };
      if (code.trim()) body.schoolCode = code.trim();
      await api.post('/auth/forgot-password', body, { auth: false });
      alertInfo('Check your email', 'If the account exists, reset instructions have been sent. Paste the code you receive in the next step.');
      setStep('reset');
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const reset = async () => {
    const problem = passwordProblem(pw);
    if (!token.trim() || problem) { setError(new Error(problem ?? 'Enter the code from your email.')); return; }
    setBusy(true); setError(undefined);
    try {
      await api.post('/auth/reset-password', { token: token.trim(), newPassword: pw }, { auth: false });
      alertInfo('Password changed', 'You can now sign in with your new password.');
      navigation.goBack();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Screen keyboard>
      <T variant="h2" style={{ marginBottom: 12 }}>{step === 'request' ? 'Reset your password' : 'Enter the code'}</T>
      {error ? <ErrorBanner error={error} /> : null}
      {step === 'request' ? (
        <View>
          <TextField label="Email or username" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" />
          <TextField label="School code" value={code} onChangeText={setCode} autoCapitalize="none" />
          <Button title="Send reset instructions" onPress={request} loading={busy} />
          <View style={{ marginTop: 8 }}><Button title="I already have a code" variant="ghost" onPress={() => setStep('reset')} /></View>
        </View>
      ) : (
        <View>
          <TextField label="Code from your email" value={token} onChangeText={setToken} autoCapitalize="none" />
          <TextField label="New password" value={pw} onChangeText={setPw} secure help="At least 10 characters, with letters and digits." />
          <Button title="Change password" onPress={reset} loading={busy} />
        </View>
      )}
    </Screen>
  );
}

export function ServerSettingsScreen({ navigation }: { navigation: any }) {
  const { apiUrl, schoolCode, setServer } = useAuth();
  const [url, setUrl] = useState(apiUrl);
  const [code, setCode] = useState(schoolCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);

  const test = async () => {
    setBusy(true); setError(undefined);
    try {
      const next = normalizeServerUrl(url);
      if (!next) throw new Error('Enter the server address.');
      await setServer(next, code);
      const { data } = await api.get<{ apiVersion?: string }>('/meta/capabilities', undefined, { auth: false });
      alertInfo('Connected', `Server reachable${data?.apiVersion ? ` (API ${data.apiVersion})` : ''}.`);
      navigation.goBack();
    } catch (e) { setError(e instanceof ApiError ? e : new Error('Could not reach that address.')); } finally { setBusy(false); }
  };

  return (
    <Screen keyboard>
      <Card><T tone="muted">Use the address your school IT team gave you, e.g. https://erp.myschool.in. Production servers must use https.</T></Card>
      {error ? <ErrorBanner error={error} /> : null}
      <TextField label="Server address" value={url} onChangeText={setUrl} autoCapitalize="none" keyboardType="email-address" placeholder="https://erp.myschool.in" />
      <TextField label="School code" value={code} onChangeText={setCode} autoCapitalize="none" />
      <Button title="Save and test" onPress={test} loading={busy} />
    </Screen>
  );
}
