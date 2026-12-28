import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  LayoutAnimation,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  UIManager,
  View,
} from 'react-native';
import { useTheme } from '../ThemeContext';
import { BloodPulseDrop } from '../components/BloodPulseDrop';
import { ChatSection } from '../components/ChatSection';
import { GeohashRadar } from '../components/GeohashRadar';
import { MapLocationPicker } from '../components/MapLocationPicker';
import { ProfileSection } from '../components/ProfileSection';
import { ThemeToggle } from '../components/ThemeToggle';
import { WorkflowStepper } from '../components/WorkflowStepper';
import { ALL_BLOOD_GROUPS, canDonateTo } from '../core/blood';
import { decodeGeohashBounds } from '../core/geohash';
import {
  AnonymousSession,
  BloodGroup,
  BloodRequest,
  FollowUpPrompt,
  RelayMessage,
  RequestStatus,
} from '../core/types';
import { AuthExpiredError, FindBloodApi } from '../services/api';
import {
  LocalZoneSnapshot,
  computeZoneFromCoords,
  detectLocalZone,
  openGoogleMapsNavigation,
  parseCoordinatesInput,
} from '../services/location';
import {
  cancelFollowUpReminders,
  notifyImmediate,
  scheduleDaily730PmFollowUps,
} from '../services/notifications';
import { clearAnonymousSession, saveAnonymousSession } from '../services/storage';
import { RADIUS } from '../theme';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

interface HomeScreenProps {
  session: AnonymousSession;
  zone: LocalZoneSnapshot;
  onSessionUpdate: (session: AnonymousSession) => void;
  onSignOut: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  session,
  zone: initialZone,
  onSessionUpdate,
  onSignOut,
}) => {
  const { colors } = useTheme();
  const [zone, setZone] = useState<LocalZoneSnapshot>(initialZone);
  const [tab, setTab] = useState<'POOL' | 'MINE' | 'CHAT' | 'PROFILE'>('POOL');
  const [requests, setRequests] = useState<BloodRequest[]>([]);
  const [messagesByReq, setMessagesByReq] = useState<Record<string, RelayMessage[]>>({});
  const [refreshing, setRefreshing] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [reqBloodGroup, setReqBloodGroup] = useState<BloodGroup>('O-');
  const [unitsNeeded, setUnitsNeeded] = useState('1');
  const [landmark, setLandmark] = useState('');
  const [locationMode, setLocationMode] = useState<'PRESENT' | 'MAP' | 'COORDS'>('PRESENT');
  const [requestZone, setRequestZone] = useState<LocalZoneSnapshot>(zone);
  const [detectingGps, setDetectingGps] = useState(false);
  const [coordPaste, setCoordPaste] = useState('');
  const [coordLat, setCoordLat] = useState('');
  const [coordLon, setCoordLon] = useState('');
  const [resolvingLink, setResolvingLink] = useState(false);

  const [selectedChatReqId, setSelectedChatReqId] = useState<string | null>(null);

  const [followUpPrompt, setFollowUpPrompt] = useState<FollowUpPrompt | null>(null);
  const [highlightedReqId, setHighlightedReqId] = useState<string | null>(null);

  const initializedFeedRef = useRef(false);
  const prevStatusByReqRef = useRef<Record<string, RequestStatus>>({});
  const prevMsgCountRef = useRef<Record<string, number>>({});

  const loadFeed = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const snap = await FindBloodApi.getFeed(session);

      if (initializedFeedRef.current) {
        for (const r of snap.requests) {
          const prevStatus = prevStatusByReqRef.current[r.id];
          const isRequester = r.requesterAnonId === session.anonymousId;
          const isDonor = r.acceptedByAnonId === session.anonymousId;

          if (!prevStatus && !isRequester && r.status === 'WAITING_FOR_DONOR' && canDonateTo(session.bloodGroup, r.bloodGroup)) {
            notifyImmediate(
              `Urgent ${r.bloodGroup} Blood Needed`,
              `${r.hospitalLandmark} · Zone #${r.centerGeohash5}`,
              { requestId: r.id }
            );
          }

          if (prevStatus === 'WAITING_FOR_DONOR' && r.status === 'DONOR_ON_THE_WAY' && isRequester) {
            notifyImmediate(
              'Donor On The Way',
              `An anonymous donor accepted your ${r.bloodGroup} request (Code ${r.handoffCode}).`,
              { requestId: r.id }
            );
          }

          const msgs = snap.messagesByRequest[r.id] || [];
          const prevCount = prevMsgCountRef.current[r.id] ?? 0;
          if (msgs.length > prevCount && (isRequester || isDonor)) {
            const latest = msgs[msgs.length - 1];
            const myRole = isRequester ? 'REQUESTER' : 'DONOR';
            if (latest.senderRole !== myRole) {
              notifyImmediate(
                `Find Blood · ${latest.senderRole}`,
                latest.text,
                { requestId: r.id }
              );
            }
          }
        }
      }

      const nextStatuses: Record<string, RequestStatus> = {};
      const nextCounts: Record<string, number> = {};
      for (const r of snap.requests) {
        nextStatuses[r.id] = r.status;
        nextCounts[r.id] = (snap.messagesByRequest[r.id] || []).length;
      }
      prevStatusByReqRef.current = nextStatuses;
      prevMsgCountRef.current = nextCounts;
      initializedFeedRef.current = true;

      setRequests(snap.requests);
      setMessagesByReq(snap.messagesByRequest);
      if (snap.pendingFollowUp) {
        setFollowUpPrompt(snap.pendingFollowUp);
      }
    } catch (e) {
      if (e instanceof AuthExpiredError) {
        await clearAnonymousSession();
        onSignOut();
        return;
      }
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, [session, onSignOut]);

  useEffect(() => {
    loadFeed();
    const interval = setInterval(() => {
      loadFeed(true);
    }, tab === 'CHAT' ? 3000 : 6000);
    return () => clearInterval(interval);
  }, [loadFeed, tab]);

  const activeChatCount = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.requesterAnonId === session.anonymousId ||
            r.acceptedByAnonId === session.anonymousId) &&
          r.status === 'DONOR_ON_THE_WAY'
      ).length,
    [requests, session.anonymousId]
  );

  const cooldownDaysRemaining = useMemo(() => {
    if (!session.cooldownUntil || session.cooldownUntil <= Date.now()) return 0;
    return Math.ceil((session.cooldownUntil - Date.now()) / (24 * 60 * 60 * 1000));
  }, [session.cooldownUntil]);

  const filteredRequests = useMemo(() => {
    if (tab === 'MINE') {
      return requests.filter(
        (r) =>
          r.requesterAnonId === session.anonymousId ||
          r.acceptedByAnonId === session.anonymousId
      );
    }
    return requests.filter((r) => r.requesterAnonId !== session.anonymousId);
  }, [requests, tab, session.anonymousId]);

  const initialMapCenter = useMemo(
    () => decodeGeohashBounds(zone.zoneGeohash5),
    [zone.zoneGeohash5]
  );

  const handleRefreshPresentLocation = async () => {
    setDetectingGps(true);
    try {
      const fresh = await detectLocalZone();
      setRequestZone(fresh);
    } finally {
      setDetectingGps(false);
    }
  };

  const handleCoordPasteChange = async (txt: string) => {
    setCoordPaste(txt);
    const parsed = parseCoordinatesInput(txt);
    if (parsed) {
      setCoordLat(String(parsed.lat));
      setCoordLon(String(parsed.lon));
      setRequestZone(computeZoneFromCoords(parsed.lat, parsed.lon, 'map'));
      return;
    }
    const urlMatch = txt.match(/https?:\/\/\S+/i);
    if (urlMatch && !resolvingLink) {
      setResolvingLink(true);
      try {
        const res = await FindBloodApi.resolveMapLink(urlMatch[0]);
        setCoordLat(String(res.lat));
        setCoordLon(String(res.lon));
        setRequestZone(computeZoneFromCoords(res.lat, res.lon, 'map'));
        if (res.label && !landmark.trim()) {
          setLandmark(res.label.split(',').slice(0, 2).join(','));
        }
      } catch (e) {
        Alert.alert(
          'Link Error',
          e instanceof Error ? e.message : 'Unable to resolve Google Maps link'
        );
      } finally {
        setResolvingLink(false);
      }
    }
  };

  const handleApplyCoords = (latStr: string, lonStr: string) => {
    const lat = parseFloat(latStr.trim());
    const lon = parseFloat(lonStr.trim());
    if (
      Number.isNaN(lat) ||
      Number.isNaN(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      Alert.alert(
        'Invalid Coordinates',
        'Enter valid Latitude (-90 to 90) and Longitude (-180 to 180), e.g. 17.4486 and 78.3816.'
      );
      return;
    }
    const next = computeZoneFromCoords(lat, lon, 'map');
    setRequestZone(next);
    Alert.alert('Coordinates Applied', `Exact pin set for zone #${next.zoneGeohash5}.`);
  };

  const handleBroadcast = async () => {
    if (!landmark.trim()) {
      Alert.alert('Missing Landmark', 'Enter a meeting area or hospital landmark.');
      return;
    }
    let activeZone = requestZone;
    if (locationMode === 'COORDS') {
      const lat = parseFloat(coordLat.trim());
      const lon = parseFloat(coordLon.trim());
      if (
        Number.isNaN(lat) ||
        Number.isNaN(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        Alert.alert(
          'Missing Coordinates',
          'Paste or enter valid Latitude & Longitude from Google Maps.'
        );
        return;
      }
      activeZone = computeZoneFromCoords(lat, lon, 'map');
      setRequestZone(activeZone);
    }
    const units = Math.max(1, Math.min(6, parseInt(unitsNeeded, 10) || 1));
    try {
      await FindBloodApi.createRequest(session, {
        bloodGroup: reqBloodGroup,
        unitsNeeded: units,
        hospitalLandmark: landmark.trim(),
        meetingLat: activeZone.lat ?? null,
        meetingLon: activeZone.lon ?? null,
        centerGeohash5: activeZone.zoneGeohash5,
        targetGeohash4Topics: activeZone.targetGeohash4Topics,
        targetGeohash5Cells: activeZone.targetGeohash5Cells,
      });
      setLandmark('');
      setCoordPaste('');
      setShowCreate(false);
      switchTab('MINE');
      await loadFeed();
    } catch (e) {
      Alert.alert('Broadcast Error', e instanceof Error ? e.message : 'Unable to broadcast');
    }
  };

  const handleAccept = async (req: BloodRequest) => {
    try {
      await FindBloodApi.acceptRequest(session, req.id);
      await scheduleDaily730PmFollowUps(req.id, req.hospitalLandmark, req.bloodGroup);
      await loadFeed();
      openGoogleMapsNavigation(
        req.centerGeohash5,
        req.hospitalLandmark,
        req.meetingLat,
        req.meetingLon
      );
    } catch (e) {
      Alert.alert('Cannot Accept', e instanceof Error ? e.message : 'Action failed');
    }
  };

  const handleTransition = async (req: BloodRequest, status: RequestStatus) => {
    try {
      await FindBloodApi.transitionRequestStatus(session, req.id, status);
      if (status === 'GOT_THE_BLOOD' || status === 'DIDNT_GET_IT') {
        await cancelFollowUpReminders(req.id);
      }
      await loadFeed();
    } catch (e) {
      Alert.alert('Update Failed', e instanceof Error ? e.message : 'Invalid transition');
    }
  };

  const handleSendChatMessage = async (requestId: string, text: string) => {
    try {
      await FindBloodApi.sendRelayMessage(session, requestId, text);
      await loadFeed(true);
    } catch (e) {
      Alert.alert('Relay Error', e instanceof Error ? e.message : 'Failed to send');
    }
  };

  const handleSimulate730Pm = async (req: BloodRequest) => {
    const prompt = await FindBloodApi.trigger730PmFollowUp(session, req.id);
    if (prompt) {
      setFollowUpPrompt(prompt);
    } else {
      await loadFeed();
    }
  };

  const handleFollowUpResponse = async (outcome: 'CONFIRMED_DONATION' | 'IGNORED') => {
    if (!followUpPrompt) return;
    const res = await FindBloodApi.respondToFollowUp(
      session,
      followUpPrompt.requestId,
      outcome
    );
    if (res.cooldownUntil) {
      await cancelFollowUpReminders(followUpPrompt.requestId);
      const updated = { ...session, cooldownUntil: res.cooldownUntil };
      await saveAnonymousSession(updated);
      onSessionUpdate(updated);
      Alert.alert(
        'Donation Confirmed',
        'Thank you! Your anonymous profile is now in a 100-day recovery cooldown.'
      );
    } else if (res.returnedToPool) {
      await cancelFollowUpReminders(followUpPrompt.requestId);
      Alert.alert(
        'Returned to Active Pool',
        '3 daily follow-ups passed without confirmation. You are back in the active donor pool.'
      );
    }
    setFollowUpPrompt(null);
    await loadFeed();
  };

  const handleReport = (requestId: string) => {
    Alert.alert(
      'Report Request or Chat',
      'Flag this thread for paid solicitation, spam, or unsafe behavior?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Report',
          style: 'destructive',
          onPress: async () => {
            try {
              await FindBloodApi.reportContent(
                session,
                requestId,
                'User flagged unsafe or commercial activity'
              );
              Alert.alert('Reported', 'Thank you. This activity has been flagged.');
            } catch {
              Alert.alert('Error', 'Unable to submit report right now.');
            }
          },
        },
      ]
    );
  };

  const switchTab = (next: 'POOL' | 'MINE' | 'CHAT' | 'PROFILE') => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setTab(next);
  };

  const handleResetLocal = async () => {
    await clearAnonymousSession();
    onSignOut();
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Delete Server Data?',
      'This removes your anonymous session from the server and signs you out.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete & Exit',
          style: 'destructive',
          onPress: async () => {
            try {
              await FindBloodApi.deleteAccount(session);
            } catch {
              // Proceed to local cleanup
            }
            await clearAnonymousSession();
            onSignOut();
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.bg }]}>
      {/* Top Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surface, borderBottomColor: colors.border },
        ]}
      >
        <View style={styles.headerLeft}>
          <BloodPulseDrop size={34} />
          <View style={styles.headerTextWrap}>
            <Text style={[styles.headerTitle, { color: colors.text }]}>
              Find Blood
            </Text>
            <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
              {session.bloodGroup} · #{session.zoneGeohash5} ·{' '}
              {FindBloodApi.isSimulatorMode() ? 'Simulator' : 'Live FCM'}
            </Text>
          </View>
        </View>
        <View style={styles.headerRight}>
          <ThemeToggle />
          <Pressable
            onPress={() => switchTab('PROFILE')}
            style={[styles.resetBtn, { backgroundColor: colors.surfaceMuted }]}
          >
            <Text style={[styles.resetText, { color: colors.slate }]}>
              {session.bloodGroup}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 100-Day Cooldown Banner */}
      {cooldownDaysRemaining > 0 ? (
        <View
          style={[
            styles.cooldownBanner,
            {
              backgroundColor: colors.emeraldSoft,
              borderBottomColor: colors.emeraldBorder,
            },
          ]}
        >
          <Text style={[styles.cooldownTitle, { color: colors.emerald }]}>
            100-Day Recovery Cooldown Active ({cooldownDaysRemaining} days left)
          </Text>
          <Text style={[styles.cooldownSub, { color: colors.slate }]}>
            You can still broadcast requests, while donor accepts are paused for safety.
          </Text>
        </View>
      ) : null}

      {/* Segmented Tabs */}
      <View
        style={[styles.segmentWrap, { backgroundColor: colors.surfaceMuted }]}
      >
        <Pressable
          onPress={() => switchTab('POOL')}
          style={[
            styles.segmentBtn,
            tab === 'POOL' && { backgroundColor: colors.surface },
          ]}
        >
          <Text
            style={[
              styles.segmentText,
              { color: tab === 'POOL' ? colors.text : colors.textSecondary },
            ]}
          >
            Pool
          </Text>
        </Pressable>
        <Pressable
          onPress={() => switchTab('MINE')}
          style={[
            styles.segmentBtn,
            tab === 'MINE' && { backgroundColor: colors.surface },
          ]}
        >
          <Text
            style={[
              styles.segmentText,
              { color: tab === 'MINE' ? colors.text : colors.textSecondary },
            ]}
          >
            Activity
          </Text>
        </Pressable>
        <Pressable
          onPress={() => switchTab('CHAT')}
          style={[
            styles.segmentBtn,
            tab === 'CHAT' && { backgroundColor: colors.surface },
          ]}
        >
          <Text
            style={[
              styles.segmentText,
              { color: tab === 'CHAT' ? colors.text : colors.textSecondary },
            ]}
          >
            {activeChatCount > 0 ? `Chat (${activeChatCount})` : 'Chat'}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => switchTab('PROFILE')}
          style={[
            styles.segmentBtn,
            tab === 'PROFILE' && { backgroundColor: colors.surface },
          ]}
        >
          <Text
            style={[
              styles.segmentText,
              { color: tab === 'PROFILE' ? colors.text : colors.textSecondary },
            ]}
          >
            Profile
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollBody}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadFeed()}
            tintColor={colors.crimson}
          />
        }
      >
        {tab === 'PROFILE' ? (
          <ProfileSection
            session={session}
            zone={zone}
            cooldownDaysRemaining={cooldownDaysRemaining}
            onSessionUpdate={onSessionUpdate}
            onZoneUpdate={setZone}
            onResetLocal={handleResetLocal}
            onDeleteAccount={handleDeleteAccount}
          />
        ) : tab === 'CHAT' ? (
          <ChatSection
            anonymousId={session.anonymousId}
            requests={requests}
            messagesByReq={messagesByReq}
            selectedRequestId={selectedChatReqId}
            onSelectRequest={setSelectedChatReqId}
            onSendMessage={handleSendChatMessage}
            onReportRequest={handleReport}
          />
        ) : (
          <>
            <GeohashRadar
              centerGeohash5={zone.zoneGeohash5}
              targetGeohash4Topics={zone.targetGeohash4Topics}
              targetGeohash5CellsCount={zone.targetGeohash5Cells.length}
              requests={filteredRequests}
              onSelectRequest={(reqId) => setHighlightedReqId(reqId)}
            />

            {filteredRequests.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: colors.text }]}>
              No active requests here
            </Text>
            <Text style={[styles.emptySub, { color: colors.textSecondary }]}>
              {tab === 'POOL'
                ? 'Requests within 25 km of your coarse geohash will appear here.'
                : 'Tap "+ Broadcast Request" below to alert nearby compatible donors.'}
            </Text>
          </View>
        ) : (
          filteredRequests.map((req) => {
            const isRequester = req.requesterAnonId === session.anonymousId;
            const isDonor = req.acceptedByAnonId === session.anonymousId;
            const compatible = canDonateTo(session.bloodGroup, req.bloodGroup);

            return (
              <View
                key={req.id}
                style={[
                  styles.reqCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor:
                      highlightedReqId === req.id
                        ? colors.crimson
                        : colors.border,
                    borderWidth: highlightedReqId === req.id ? 1.5 : 1,
                  },
                ]}
              >
                <View style={styles.reqTopRow}>
                  <View
                    style={[
                      styles.bloodBadge,
                      {
                        backgroundColor: colors.crimsonSoft,
                        borderColor: colors.crimsonBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.bloodBadgeText, { color: colors.crimson }]}
                    >
                      {req.bloodGroup}
                    </Text>
                  </View>
                  <View style={styles.reqMeta}>
                    <Text style={[styles.hospital, { color: colors.text }]}>
                      {req.hospitalLandmark}
                    </Text>
                    <Text
                      style={[styles.metaSub, { color: colors.textSecondary }]}
                    >
                      {req.unitsNeeded} unit{req.unitsNeeded > 1 ? 's' : ''} ·
                      Zone #{req.centerGeohash5}
                      {isRequester || isDonor
                        ? ` · Code ${req.handoffCode}`
                        : ''}
                    </Text>
                  </View>
                  {!isRequester && (
                    <View
                      style={[
                        styles.compatPill,
                        {
                          backgroundColor: compatible
                            ? colors.emeraldSoft
                            : colors.surfaceMuted,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.compatText,
                          {
                            color: compatible
                              ? colors.emerald
                              : colors.textMuted,
                          },
                        ]}
                      >
                        {compatible ? 'Match' : 'Incompatible'}
                      </Text>
                    </View>
                  )}
                </View>

                <WorkflowStepper status={req.status} />

                <View style={styles.actionRow}>
                  {!isRequester &&
                    req.status === 'WAITING_FOR_DONOR' &&
                    compatible &&
                    cooldownDaysRemaining === 0 && (
                      <Pressable
                        onPress={() => handleAccept(req)}
                        style={[
                          styles.acceptBtn,
                          { backgroundColor: colors.crimson },
                        ]}
                      >
                        <Text style={styles.acceptBtnText}>
                          Accept & Head There
                        </Text>
                      </Pressable>
                    )}

                  {(isRequester || isDonor) &&
                    req.status === 'DONOR_ON_THE_WAY' && (
                      <Pressable
                        onPress={() => {
                          setSelectedChatReqId(req.id);
                          setTab('CHAT');
                        }}
                        style={[
                          styles.outlineBtn,
                          {
                            borderColor: colors.border,
                            backgroundColor: colors.surface,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.outlineBtnText,
                            { color: colors.slate },
                          ]}
                        >
                          Open Chat
                        </Text>
                      </Pressable>
                    )}

                  {(req.status === 'WAITING_FOR_DONOR' ||
                    req.status === 'DONOR_ON_THE_WAY') && (
                    <Pressable
                      onPress={() =>
                        openGoogleMapsNavigation(
                          req.centerGeohash5,
                          req.hospitalLandmark,
                          req.meetingLat,
                          req.meetingLon
                        )
                      }
                      style={[
                        styles.outlineBtn,
                        {
                          borderColor: colors.border,
                          backgroundColor: colors.surface,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.outlineBtnText,
                          { color: colors.text },
                        ]}
                      >
                        Open in Google Maps
                      </Text>
                    </Pressable>
                  )}

                  {isDonor && req.status === 'DONOR_ON_THE_WAY' && (
                    <Pressable
                      onPress={() => handleSimulate730Pm(req)}
                      style={[
                        styles.amberBtn,
                        {
                          backgroundColor: colors.amberSoft,
                          borderColor: colors.amberBorder,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.amberBtnText, { color: colors.amber }]}
                      >
                        7:30 PM Check ({req.followUpCount}/3)
                      </Text>
                    </Pressable>
                  )}

                  {isRequester &&
                    (req.status === 'WAITING_FOR_DONOR' ||
                      req.status === 'DONOR_ON_THE_WAY') && (
                      <>
                        <Pressable
                          onPress={() =>
                            handleTransition(req, 'GOT_THE_BLOOD')
                          }
                          style={[
                            styles.emeraldBtn,
                            { backgroundColor: colors.emerald },
                          ]}
                        >
                          <Text style={styles.emeraldBtnText}>
                            Got the blood
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleTransition(req, 'DIDNT_GET_IT')}
                          style={[
                            styles.outlineBtn,
                            {
                              borderColor: colors.border,
                              backgroundColor: colors.surface,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.outlineBtnText,
                              { color: colors.slate },
                            ]}
                          >
                            Didn't get it
                          </Text>
                        </Pressable>
                      </>
                    )}
                </View>
              </View>
            );
          })
        )}
          </>
        )}
      </ScrollView>

      {/* Floating Broadcast CTA */}
      {tab !== 'CHAT' && tab !== 'PROFILE' && (
        <Pressable
          onPress={() => setShowCreate(true)}
          style={[styles.fab, { backgroundColor: colors.crimson }]}
        >
          <Text style={styles.fabText}>+ Broadcast Request</Text>
        </Pressable>
      )}

      {/* Create Request Modal */}
      <Modal visible={showCreate} animationType="slide" transparent>
        <View
          style={[
            styles.modalBackdrop,
            { backgroundColor: colors.modalOverlay },
          ]}
        >
          <View
            style={[styles.modalSheet, { backgroundColor: colors.surface }]}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                Broadcast Blood Request
              </Text>
              <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
                Routed anonymously to {requestZone.targetGeohash4Topics.length}{' '}
                geohash zones within 25 km (#{requestZone.zoneGeohash5}).
              </Text>

              <Text style={[styles.label, { color: colors.slate }]}>
                Blood Group Needed
              </Text>
              <View style={styles.chipGrid}>
                {ALL_BLOOD_GROUPS.map((bg) => (
                  <Pressable
                    key={bg}
                    onPress={() => setReqBloodGroup(bg)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor:
                          reqBloodGroup === bg
                            ? colors.crimsonSoft
                            : colors.surfaceMuted,
                        borderColor:
                          reqBloodGroup === bg ? colors.crimson : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color:
                            reqBloodGroup === bg ? colors.crimson : colors.slate,
                        },
                      ]}
                    >
                      {bg}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={[styles.label, { color: colors.slate }]}>
                Request Location (25 km Broadcast Center)
              </Text>
              <View
                style={[
                  styles.segmentWrap,
                  {
                    marginHorizontal: 0,
                    marginTop: 2,
                    marginBottom: 10,
                    backgroundColor: colors.surfaceMuted,
                  },
                ]}
              >
                <Pressable
                  onPress={() => {
                    setLocationMode('PRESENT');
                    handleRefreshPresentLocation();
                  }}
                  style={[
                    styles.segmentBtn,
                    locationMode === 'PRESENT' && {
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        color:
                          locationMode === 'PRESENT'
                            ? colors.text
                            : colors.textSecondary,
                        fontSize: 12,
                      },
                    ]}
                  >
                    Present
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setLocationMode('MAP')}
                  style={[
                    styles.segmentBtn,
                    locationMode === 'MAP' && {
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        color:
                          locationMode === 'MAP'
                            ? colors.text
                            : colors.textSecondary,
                        fontSize: 12,
                      },
                    ]}
                  >
                    Map Pin
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setLocationMode('COORDS')}
                  style={[
                    styles.segmentBtn,
                    locationMode === 'COORDS' && {
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentText,
                      {
                        color:
                          locationMode === 'COORDS'
                            ? colors.text
                            : colors.textSecondary,
                        fontSize: 12,
                      },
                    ]}
                  >
                    Coordinates
                  </Text>
                </Pressable>
              </View>

              {locationMode === 'PRESENT' ? (
                <View
                  style={[
                    styles.presentLocBox,
                    {
                      backgroundColor: colors.surfaceMuted,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.presentLocTitle, { color: colors.text }]}>
                      Zone #{requestZone.zoneGeohash5}
                    </Text>
                    <Text
                      style={[
                        styles.presentLocSub,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {detectingGps
                        ? 'Detecting present location...'
                        : `Exact GPS (${requestZone.lat?.toFixed(4) ?? '?'}, ${requestZone.lon?.toFixed(4) ?? '?'}) · ${requestZone.targetGeohash4Topics.length} FCM zones`}
                    </Text>
                  </View>
                  <Pressable
                    onPress={handleRefreshPresentLocation}
                    style={[
                      styles.outlineBtn,
                      {
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                      },
                    ]}
                  >
                    <Text style={[styles.outlineBtnText, { color: colors.slate, fontSize: 12 }]}>
                      Refresh
                    </Text>
                  </Pressable>
                </View>
              ) : locationMode === 'MAP' ? (
                <MapLocationPicker
                  initialLat={initialMapCenter.lat}
                  initialLon={initialMapCenter.lon}
                  onSelectZone={(selectedZone, suggestedLabel) => {
                    setRequestZone(selectedZone);
                    if (suggestedLabel && !landmark.trim()) {
                      setLandmark(suggestedLabel.split(',').slice(0, 2).join(','));
                    }
                  }}
                />
              ) : (
                <View
                  style={[
                    styles.coordsBox,
                    {
                      backgroundColor: colors.surfaceMuted,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.coordsHeader}>
                    <Text style={[styles.presentLocTitle, { color: colors.text }]}>
                      Exact Google Maps Coordinates
                    </Text>
                    <Pressable
                      onPress={() => Linking.openURL('https://maps.google.com')}
                      style={[
                        styles.outlineBtn,
                        {
                          borderColor: colors.border,
                          backgroundColor: colors.surface,
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                        },
                      ]}
                    >
                      <Text style={[styles.outlineBtnText, { color: colors.crimson, fontSize: 11 }]}>
                        Open Maps
                      </Text>
                    </Pressable>
                  </View>
                  <Text style={[styles.coordsHint, { color: colors.textSecondary }]}>
                    1. Open Google Maps and long-press your exact meeting spot.
                    {'\n'}2. Copy the coordinates (e.g. 17.4486, 78.3816) and paste below.
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: colors.bg,
                        borderColor: colors.border,
                        color: colors.text,
                        marginBottom: 8,
                      },
                    ]}
                    placeholder="Paste '17.4486, 78.3816' or Maps link..."
                    placeholderTextColor={colors.textMuted}
                    value={coordPaste}
                    onChangeText={handleCoordPasteChange}
                  />
                  {resolvingLink && (
                    <View style={styles.resolvingRow}>
                      <ActivityIndicator size="small" color={colors.crimson} />
                      <Text style={[styles.coordsHint, { color: colors.textSecondary, marginBottom: 0 }]}>
                        Resolving exact location from Google Maps link...
                      </Text>
                    </View>
                  )}
                  <View style={styles.latLonRow}>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 1,
                          backgroundColor: colors.bg,
                          borderColor: colors.border,
                          color: colors.text,
                        },
                      ]}
                      placeholder="Latitude (e.g. 17.4486)"
                      placeholderTextColor={colors.textMuted}
                      keyboardType="numbers-and-punctuation"
                      value={coordLat}
                      onChangeText={setCoordLat}
                    />
                    <TextInput
                      style={[
                        styles.input,
                        {
                          flex: 1,
                          backgroundColor: colors.bg,
                          borderColor: colors.border,
                          color: colors.text,
                        },
                      ]}
                      placeholder="Longitude (e.g. 78.3816)"
                      placeholderTextColor={colors.textMuted}
                      keyboardType="numbers-and-punctuation"
                      value={coordLon}
                      onChangeText={setCoordLon}
                    />
                  </View>
                  <Pressable
                    onPress={() => handleApplyCoords(coordLat, coordLon)}
                    style={[
                      styles.outlineBtn,
                      {
                        marginTop: 8,
                        borderColor: colors.crimsonBorder,
                        backgroundColor: colors.crimsonSoft,
                        alignItems: 'center',
                      },
                    ]}
                  >
                    <Text style={[styles.outlineBtnText, { color: colors.crimson, fontSize: 12 }]}>
                      Apply Exact Coordinates
                    </Text>
                  </Pressable>
                </View>
              )}

              <Text style={[styles.label, { color: colors.slate }]}>
                Meeting Area / Landmark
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
                placeholder="e.g. MG Road Metro Gate 2 or City Center"
                placeholderTextColor={colors.textMuted}
                value={landmark}
                onChangeText={setLandmark}
              />

              <Text style={[styles.label, { color: colors.slate }]}>
                Units Needed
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
                keyboardType="number-pad"
                maxLength={1}
                value={unitsNeeded}
                onChangeText={setUnitsNeeded}
              />

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setShowCreate(false)}
                  style={[
                    styles.outlineBtn,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[styles.outlineBtnText, { color: colors.slate }]}
                  >
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleBroadcast}
                  style={[styles.acceptBtn, { backgroundColor: colors.crimson }]}
                >
                  <Text style={styles.acceptBtnText}>Broadcast to 25 km</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 7:30 PM Daily Follow-Up Modal */}
      <Modal visible={!!followUpPrompt} animationType="fade" transparent>
        <View
          style={[
            styles.modalBackdrop,
            { backgroundColor: colors.modalOverlay },
          ]}
        >
          <View
            style={[styles.modalSheet, { backgroundColor: colors.surface }]}
          >
            <Text style={[styles.modalTitle, { color: colors.text }]}>
              7:30 PM Check-In (Day {followUpPrompt?.dayNumber}/3)
            </Text>
            <Text style={[styles.modalSub, { color: colors.textSecondary }]}>
              Did you complete the {followUpPrompt?.bloodGroup} donation at{' '}
              {followUpPrompt?.hospitalLandmark}?
            </Text>
            <Text
              style={[
                styles.followUpNote,
                {
                  color: colors.textSecondary,
                  backgroundColor: colors.surfaceMuted,
                },
              ]}
            >
              Confirming locks your profile into a 100-day recovery cooldown.
              Ignoring all 3 daily prompts returns you to the active donor pool.
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => handleFollowUpResponse('IGNORED')}
                style={[
                  styles.outlineBtn,
                  { borderColor: colors.border, backgroundColor: colors.surface },
                ]}
              >
                <Text style={[styles.outlineBtnText, { color: colors.slate }]}>
                  Ignore / Not Yet
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleFollowUpResponse('CONFIRMED_DONATION')}
                style={[
                  styles.emeraldBtn,
                  { backgroundColor: colors.emerald },
                ]}
              >
                <Text style={styles.emeraldBtnText}>Yes, I Donated</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTextWrap: {
    marginLeft: 10,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: { fontSize: 18, fontWeight: '700' },
  headerSub: { fontSize: 11, marginTop: 2 },
  resetBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
  },
  resetText: { fontSize: 12, fontWeight: '600' },
  cooldownBanner: {
    borderBottomWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  cooldownTitle: { fontSize: 13, fontWeight: '700' },
  cooldownSub: { fontSize: 12, marginTop: 2 },
  segmentWrap: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: RADIUS.pill,
    padding: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
  },
  segmentText: { fontSize: 13, fontWeight: '600' },
  scrollBody: { padding: 16, paddingBottom: 96 },
  emptyCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 4,
  },
  reqCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 16,
    marginBottom: 12,
  },
  reqTopRow: { flexDirection: 'row', alignItems: 'center' },
  bloodBadge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  bloodBadgeText: { fontSize: 15, fontWeight: '700' },
  reqMeta: { flex: 1 },
  hospital: { fontSize: 14, fontWeight: '600' },
  metaSub: { fontSize: 12, marginTop: 2 },
  compatPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  compatText: { fontSize: 11, fontWeight: '600' },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  acceptBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
  },
  acceptBtnText: { color: '#FFF', fontSize: 13, fontWeight: '600' },
  emeraldBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
  },
  emeraldBtnText: { color: '#FFF', fontSize: 13, fontWeight: '600' },
  amberBtn: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
  },
  amberBtnText: { fontSize: 12, fontWeight: '600' },
  outlineBtn: {
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
  },
  outlineBtnText: { fontSize: 13, fontWeight: '600' },
  fab: {
    position: 'absolute',
    bottom: 22,
    alignSelf: 'center',
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: RADIUS.pill,
    elevation: 4,
  },
  fabText: { color: '#FFF', fontSize: 14, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: 20,
    maxHeight: '85%',
  },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  modalSub: { fontSize: 13, marginTop: 4, marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '600', marginTop: 10, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: '600' },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  presentLocBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    padding: 12,
  },
  presentLocTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  presentLocSub: {
    fontSize: 11,
    marginTop: 2,
  },
  coordsBox: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    padding: 12,
  },
  coordsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  coordsHint: {
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
  },
  latLonRow: {
    flexDirection: 'row',
    gap: 8,
  },
  resolvingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  chatBox: {
    maxHeight: 200,
    borderRadius: RADIUS.sm,
    padding: 10,
    marginBottom: 10,
  },
  chatBubble: {
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    padding: 10,
    marginBottom: 8,
  },
  chatSender: { fontSize: 10, fontWeight: '700', marginBottom: 2 },
  chatText: { fontSize: 13 },
  chatInputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  followUpNote: {
    fontSize: 12,
    padding: 12,
    borderRadius: RADIUS.sm,
    lineHeight: 18,
  },
});
