import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { ApiError } from '../lib/api';
import { useApp } from '../lib/AppContext';

// The site paints its login door dark no matter the theme; the app follows it.
const palette = {
  canvas: '#101114',
  card: '#17191C',
  ink: '#F2F3F4',
  muted: '#8A9099',
  line: '#2A2C30',
  brand: '#C34B55',
};

export default function Login() {
  const { me, t, signIn, confirmOtp } = useApp();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (me) router.replace('/feed');
  }, [me, router]);

  async function submit() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (challenge) {
        await confirmOtp(challenge, code.trim());
        router.replace('/feed');
      } else {
        const next = await signIn(email.trim().toLowerCase(), password);
        if (next) {
          setChallenge(next.challenge);
          setHint(next.email_hint || '');
          setPassword('');
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const emailReadOnly = challenge !== null;

  return (
    <KeyboardAvoidingView style={s.wrap} behavior={undefined}>
      <View style={s.card}>
        <Text style={s.word}>Exposing</Text>
        <Text style={s.lead}>{challenge ? t('codeDetail') : t('signIn')}</Text>
        {hint ? <Text style={s.hint}>{t('codeSentTo', { email: hint })}</Text> : null}

        <TextInput
          style={[s.field, emailReadOnly && s.fieldOff]}
          placeholder={t('email')}
          placeholderTextColor={palette.muted}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          editable={!emailReadOnly}
        />
        <TextInput
          style={s.field}
          placeholder={challenge ? '123456' : t('password')}
          placeholderTextColor={palette.muted}
          value={challenge ? code : password}
          onChangeText={challenge ? setCode : setPassword}
          secureTextEntry={challenge === null}
          keyboardType={challenge ? 'number-pad' : 'default'}
          autoCapitalize="none"
        />

        {error ? <Text style={s.error}>{error}</Text> : null}

        <Pressable style={s.go} onPress={submit} disabled={busy || (!challenge && (!email || !password))}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={s.goText}>{challenge ? t('confirm') : t('signIn')}</Text>}
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: palette.canvas, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 420, backgroundColor: palette.card, borderRadius: 16, padding: 24, gap: 14 },
  word: { fontSize: 30, fontWeight: '800', color: palette.ink, letterSpacing: 1 },
  lead: { fontSize: 15, color: palette.muted },
  hint: { fontSize: 13, color: palette.muted },
  field: { borderWidth: 1, borderColor: palette.line, borderRadius: 12, paddingHorizontal: 14, height: 48, fontSize: 16, color: palette.ink, backgroundColor: palette.canvas },
  fieldOff: { opacity: 0.5 },
  error: { color: palette.brand, fontSize: 13 },
  go: { height: 48, borderRadius: 24, backgroundColor: palette.brand, alignItems: 'center', justifyContent: 'center' },
  goText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
