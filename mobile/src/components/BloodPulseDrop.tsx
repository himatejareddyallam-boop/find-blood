import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useTheme } from '../ThemeContext';

interface BloodPulseDropProps {
  size?: number;
}

/**
 * Animated blood-drop emblem with dual concentric heartbeat ripple rings.
 */
export const BloodPulseDrop: React.FC<BloodPulseDropProps> = ({ size = 48 }) => {
  const { colors } = useTheme();
  const ring1 = useRef(new Animated.Value(0)).current;
  const ring2 = useRef(new Animated.Value(0)).current;
  const beat = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const createRipple = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 2200,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      );

    // Subtle lub-dub heartbeat scale on the drop itself
    const heartbeat = Animated.loop(
      Animated.sequence([
        Animated.timing(beat, {
          toValue: 1.09,
          duration: 180,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(beat, {
          toValue: 1,
          duration: 160,
          useNativeDriver: true,
        }),
        Animated.timing(beat, {
          toValue: 1.06,
          duration: 150,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(beat, {
          toValue: 1,
          duration: 160,
          useNativeDriver: true,
        }),
        Animated.delay(1550),
      ])
    );

    const a1 = createRipple(ring1, 0);
    const a2 = createRipple(ring2, 950);
    a1.start();
    a2.start();
    heartbeat.start();

    return () => {
      a1.stop();
      a2.stop();
      heartbeat.stop();
    };
  }, [beat, ring1, ring2]);

  const dropSize = size * 0.52;

  const ringStyle = (val: Animated.Value) => ({
    width: size,
    height: size,
    borderRadius: size / 2,
    borderColor: colors.crimson,
    transform: [
      {
        scale: val.interpolate({
          inputRange: [0, 1],
          outputRange: [0.85, 1.75],
        }),
      },
    ],
    opacity: val.interpolate({
      inputRange: [0, 0.25, 1],
      outputRange: [0, 0.45, 0],
    }),
  });

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <Animated.View style={[styles.ring, ringStyle(ring1)]} />
      <Animated.View style={[styles.ring, ringStyle(ring2)]} />
      <Animated.View
        style={[
          styles.core,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.crimsonSoft,
            borderColor: colors.crimsonBorder,
            transform: [{ scale: beat }],
          },
        ]}
      >
        {/* Teardrop geometry: rounded square rotated 45deg with sharp top-left corner */}
        <View
          style={{
            width: dropSize,
            height: dropSize,
            backgroundColor: colors.crimson,
            borderTopLeftRadius: 2,
            borderTopRightRadius: dropSize / 2,
            borderBottomLeftRadius: dropSize / 2,
            borderBottomRightRadius: dropSize / 2,
            transform: [{ rotate: '45deg' }, { translateY: size * 0.04 }],
          }}
        />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
    borderWidth: 1.5,
  },
  core: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});
