import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../ThemeContext';
import { REQUEST_STATUS_LABELS } from '../core/blood';
import { RequestStatus } from '../core/types';
import { RADIUS } from '../theme';

interface WorkflowStepperProps {
  status: RequestStatus;
}

const ORDERED_STEPS: RequestStatus[] = [
  'WAITING_FOR_DONOR',
  'DONOR_ON_THE_WAY',
  'GOT_THE_BLOOD',
];

export const WorkflowStepper: React.FC<WorkflowStepperProps> = ({ status }) => {
  const { colors } = useTheme();
  const isFailed = status === 'DIDNT_GET_IT';
  const activeIndex = isFailed ? 2 : ORDERED_STEPS.indexOf(status);

  const activePulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (status === 'GOT_THE_BLOOD' || status === 'DIDNT_GET_IT') {
      activePulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(activePulse, {
          toValue: 1.45,
          duration: 850,
          useNativeDriver: true,
        }),
        Animated.timing(activePulse, {
          toValue: 1,
          duration: 850,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [status, activePulse]);

  const statusColor =
    status === 'GOT_THE_BLOOD'
      ? colors.emerald
      : status === 'DIDNT_GET_IT'
      ? colors.crimson
      : status === 'DONOR_ON_THE_WAY'
      ? colors.amber
      : colors.crimson;

  return (
    <View style={styles.container}>
      <View style={styles.trackRow}>
        {ORDERED_STEPS.map((step, idx) => {
          const isCompleted =
            idx < activeIndex || (status === 'GOT_THE_BLOOD' && idx === 2);
          const isCurrent = idx === activeIndex && !isFailed;
          const isFailedStep = isFailed && idx === 2;

          const dotBg = isCompleted
            ? colors.emerald
            : isFailedStep
            ? colors.crimson
            : isCurrent
            ? statusColor
            : colors.border;

          return (
            <React.Fragment key={step}>
              <View style={styles.dotWrap}>
                {isCurrent && (
                  <Animated.View
                    style={[
                      styles.halo,
                      {
                        backgroundColor: dotBg,
                        transform: [{ scale: activePulse }],
                        opacity: 0.28,
                      },
                    ]}
                  />
                )}
                <View style={[styles.dot, { backgroundColor: dotBg }]} />
              </View>
              {idx < ORDERED_STEPS.length - 1 && (
                <View
                  style={[
                    styles.line,
                    {
                      backgroundColor:
                        idx < activeIndex ? colors.emerald : colors.border,
                    },
                  ]}
                />
              )}
            </React.Fragment>
          );
        })}
      </View>
      <View style={styles.labelRow}>
        <Text
          style={[
            styles.statusLabel,
            {
              color: statusColor,
              backgroundColor: colors.surfaceMuted,
            },
          ]}
        >
          {REQUEST_STATUS_LABELS[status]}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: 10,
    marginBottom: 4,
  },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dotWrap: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  halo: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  line: {
    flex: 1,
    height: 2,
    marginHorizontal: 4,
  },
  labelRow: {
    marginTop: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
  },
});
