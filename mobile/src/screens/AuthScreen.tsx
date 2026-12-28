import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useTheme } from '../ThemeContext';
import { BloodPulseDrop } from '../components/BloodPulseDrop';
import { FloatingDroplets } from '../components/FloatingDroplets';
import { ThemeToggle } from '../components/ThemeToggle';
import { ALL_BLOOD_GROUPS } from '../core/blood';
import { AnonymousSession, BloodGroup } from '../core/types';
import { FindBloodApi } from '../services/api';
import { getFcmDeviceToken } from '../services/notifications';
import {
  LocalZoneSnapshot,
  ZONE_PRESETS,
  computeZoneFromCoords,
  detectLocalZone,
} from '../services/location';
import { saveAnonymousSession } from '../services/storage';
import { RADIUS } from '../theme';

interface AuthScreenProps {
  onAuthenticated: (session: AnonymousSession, zone: LocalZoneSnapshot) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>('O-');
  const [zone, setZone] = useState<LocalZoneSnapshot | null>(null);
  const [step, setStep] = useState<'EMAIL' | 'OTP'>('EMAIL');
  const [challengeId, setChallengeId] = useState('');
  const [demoOtp, setDemoOtp] = useState<string | undefined>();
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [showTermsModal, setShowTermsModal] = useState(false);

  useEffect(() => {
    detectLocalZone().then(setZone);
  }, []);

  const handleRequestOtp = async () => {
    setError(null);
    if (name.trim().length < 2) {
      setError('Please enter your name (at least 2 characters).');
      return;
    }
    if (!acceptedTerms) {
      setError('Please accept the Terms, Privacy & Safety notice to continue.');
      return;
    }
    const trimmed = email.trim();
    if (!trimmed.includes('@') || !trimmed.includes('.')) {
      setError('Enter a valid email address for the one-time passcode.');
      return;
    }
    setLoading(true);
    try {
      const res = await FindBloodApi.requestOtp(trimmed);
      setChallengeId(res.challengeId);
      setDemoOtp(res.demoOtpCode);
      setStep('OTP');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to send OTP');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!zone) return;
    setError(null);
    if (otpCode.trim().length < 6) {
      setError('Enter the 6-digit passcode.');
      return;
    }
    setLoading(true);
    try {
      const fcmToken = await getFcmDeviceToken();
      const session = await FindBloodApi.verifyOtp(
        challengeId,
        otpCode.trim(),
        bloodGroup,
        zone.zoneGeohash4,
        zone.zoneGeohash5,
        fcmToken,
        zone.targetGeohash4Topics,
        name.trim()
      );
      await saveAnonymousSession(session);
      onAuthenticated(session, zone);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: colors.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <FloatingDroplets />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topRow}>
          <View style={styles.brandRow}>
            <BloodPulseDrop size={48} />
            <View style={styles.brandTextWrap}>
              <Text style={[styles.brandTitle, { color: colors.text }]}>
                Find Blood
              </Text>
              <Text style={[styles.brandSubtitle, { color: colors.textSecondary }]}>
                Decentralized · Privacy-First
              </Text>
            </View>
          </View>
          <ThemeToggle />
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {step === 'EMAIL' ? (
            <>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Anonymous Sign-In
              </Text>
              <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
                Your email is used solely to deliver a one-time passcode. Upon
                verification, an anonymous local token is generated and no
                personal data is stored.
              </Text>

              <Text style={[styles.label, { color: colors.slate }]}>
                Your Name
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.bg,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
                placeholder="Enter your name"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
                value={name}
                onChangeText={setName}
              />

              <Text style={[styles.label, { color: colors.slate }]}>
                Email Address
              </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.bg,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
                placeholder="you@example.com"
                placeholderTextColor={colors.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                value={email}
                onChangeText={setEmail}
              />

              <Text style={[styles.label, { color: colors.slate }]}>
                Your Blood Group
              </Text>
              <View style={styles.chipGrid}>
                {ALL_BLOOD_GROUPS.map((bg) => {
                  const selected = bg === bloodGroup;
                  return (
                    <Pressable
                      key={bg}
                      onPress={() => setBloodGroup(bg)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected
                            ? colors.crimsonSoft
                            : colors.surfaceMuted,
                          borderColor: selected ? colors.crimson : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: selected ? colors.crimson : colors.slate },
                        ]}
                      >
                        {bg}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.label, { color: colors.slate }]}>
                Coarse Geohash Zone (On-Device Only)
              </Text>
              <View
                style={[
                  styles.zoneBox,
                  { backgroundColor: colors.surfaceMuted },
                ]}
              >
                <Text style={[styles.zoneHash, { color: colors.text }]}>
                  {zone
                    ? `#${zone.zoneGeohash5} (${zone.targetGeohash4Topics.length} FCM zones)`
                    : 'Detecting zone...'}
                </Text>
                <View style={styles.presetRow}>
                  {ZONE_PRESETS.map((p) => (
                    <Pressable
                      key={p.label}
                      onPress={() =>
                        setZone(computeZoneFromCoords(p.lat, p.lon, 'preset'))
                      }
                      style={[
                        styles.presetBtn,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.presetText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {p.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <View style={styles.termsRow}>
                <Pressable
                  onPress={() => setAcceptedTerms(!acceptedTerms)}
                  style={[
                    styles.checkbox,
                    {
                      borderColor: acceptedTerms ? colors.crimson : colors.border,
                      backgroundColor: acceptedTerms
                        ? colors.crimson
                        : 'transparent',
                    },
                  ]}
                >
                  {acceptedTerms ? (
                    <Text style={styles.checkmark}>✓</Text>
                  ) : null}
                </Pressable>
                <Text style={[styles.termsText, { color: colors.textSecondary }]}>
                  I agree to the{' '}
                  <Text
                    onPress={() => setShowTermsModal(true)}
                    style={[styles.termsLink, { color: colors.crimson }]}
                  >
                    Terms, Privacy & Medical Disclaimer
                  </Text>
                  .
                </Text>
              </View>

              {error ? (
                <Text style={[styles.error, { color: colors.crimson }]}>
                  {error}
                </Text>
              ) : null}

              <Pressable
                onPress={handleRequestOtp}
                disabled={loading || !zone}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: colors.crimson },
                  (pressed || loading) && styles.btnPressed,
                ]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    Send One-Time Passcode
                  </Text>
                )}
              </Pressable>
            </>
          ) : (
            <>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Enter 6-Digit Passcode
              </Text>
              <Text style={[styles.cardBody, { color: colors.textSecondary }]}>
                Validating generates your anonymous local token for zone{' '}
                <Text style={styles.bold}>#{zone?.zoneGeohash5}</Text>.
              </Text>

              {demoOtp ? (
                <Pressable
                  onPress={() => setOtpCode(demoOtp)}
                  style={[
                    styles.demoBanner,
                    { backgroundColor: colors.amberSoft },
                  ]}
                >
                  <Text style={[styles.demoText, { color: colors.amber }]}>
                    Simulator OTP: <Text style={styles.bold}>{demoOtp}</Text>{' '}
                    (tap to fill)
                  </Text>
                </Pressable>
              ) : null}

              <TextInput
                style={[
                  styles.input,
                  styles.otpInput,
                  {
                    backgroundColor: colors.bg,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
                placeholder="000000"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                maxLength={6}
                value={otpCode}
                onChangeText={setOtpCode}
              />

              <View style={styles.termsRow}>
                <Pressable
                  onPress={() => setAcceptedTerms(!acceptedTerms)}
                  style={[
                    styles.checkbox,
                    {
                      borderColor: acceptedTerms ? colors.crimson : colors.border,
                      backgroundColor: acceptedTerms
                        ? colors.crimson
                        : 'transparent',
                    },
                  ]}
                >
                  {acceptedTerms ? (
                    <Text style={styles.checkmark}>✓</Text>
                  ) : null}
                </Pressable>
                <Text style={[styles.termsText, { color: colors.textSecondary }]}>
                  I agree to the{' '}
                  <Text
                    onPress={() => setShowTermsModal(true)}
                    style={[styles.termsLink, { color: colors.crimson }]}
                  >
                    Terms, Privacy & Medical Disclaimer
                  </Text>
                  .
                </Text>
              </View>

              {error ? (
                <Text style={[styles.error, { color: colors.crimson }]}>
                  {error}
                </Text>
              ) : null}

              <Pressable
                onPress={handleVerifyOtp}
                disabled={loading}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: colors.crimson },
                  (pressed || loading) && styles.btnPressed,
                ]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>
                    Verify & Generate Token
                  </Text>
                )}
              </Pressable>

              <Pressable
                onPress={() => {
                  setStep('EMAIL');
                  setOtpCode('');
                  setError(null);
                }}
                style={styles.secondaryBtn}
              >
                <Text
                  style={[
                    styles.secondaryBtnText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Change Email
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>

      <Modal visible={showTermsModal} animationType="slide" transparent>
        <View
          style={[
            styles.modalBackdrop,
            { backgroundColor: colors.modalOverlay },
          ]}
        >
          <View
            style={[styles.modalSheet, { backgroundColor: colors.surface }]}
          >
            <Text style={[styles.cardTitle, { color: colors.text }]}>
              Terms, Privacy & Medical Disclaimer
            </Text>
            <ScrollView style={styles.modalScroll}>
              <Text style={[styles.modalBody, { color: colors.textSecondary }]}>
                <Text style={styles.bold}>1. Voluntary & Non-Commercial: </Text>
                Find Blood is a free community coordination tool. Buying,
                selling, or soliciting payment for blood is strictly prohibited.
                {"\n\n"}
                <Text style={styles.bold}>2. Licensed Facilities Only: </Text>
                Find Blood does not collect, screen, or supply blood. All donor
                screening, cross-matching, and transfusions must occur at a
                licensed hospital or blood bank.
                {"\n\n"}
                <Text style={styles.bold}>3. No Medical Liability: </Text>
                We do not verify medical eligibility or guarantee donor
                availability. In emergencies, contact local emergency services
                or a licensed blood bank immediately.
                {"\n\n"}
                <Text style={styles.bold}>4. Privacy-First Data: </Text>
                Your email is hashed one-way for OTP & the 100-day safety
                cooldown and is never stored in plain text. Only coarse
                geohash zones are used—never exact GPS.
              </Text>
            </ScrollView>
            <Pressable
              onPress={() => {
                setAcceptedTerms(true);
                setShowTermsModal(false);
              }}
              style={[styles.primaryBtn, { backgroundColor: colors.crimson }]}
            >
              <Text style={styles.primaryBtnText}>Accept & Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 20,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 22,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  brandTextWrap: {
    marginLeft: 14,
  },
  brandTitle: {
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  brandSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  card: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 20,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  cardBody: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 16,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  otpInput: {
    textAlign: 'center',
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 6,
    marginVertical: 10,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  zoneBox: {
    borderRadius: RADIUS.sm,
    padding: 12,
  },
  zoneHash: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetBtn: {
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  presetText: {
    fontSize: 11,
    fontWeight: '500',
  },
  demoBanner: {
    borderRadius: RADIUS.sm,
    padding: 10,
    marginBottom: 8,
  },
  demoText: {
    fontSize: 12,
    textAlign: 'center',
  },
  bold: {
    fontWeight: '700',
  },
  error: {
    fontSize: 12,
    marginTop: 10,
  },
  primaryBtn: {
    borderRadius: RADIUS.sm,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  btnPressed: {
    opacity: 0.85,
  },
  primaryBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '600',
  },
  secondaryBtn: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 6,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '500',
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    gap: 10,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    color: '#FFF',
    fontSize: 12,
    fontWeight: '700',
  },
  termsText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  termsLink: {
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: 20,
    maxHeight: '80%',
  },
  modalScroll: {
    marginTop: 10,
    maxHeight: 300,
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 20,
  },
});
