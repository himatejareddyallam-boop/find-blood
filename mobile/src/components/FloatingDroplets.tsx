import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useTheme } from '../ThemeContext';

const DROPLETS = [
  { left: '12%', size: 12, duration: 6400, delay: 0 },
  { left: '34%', size: 9, duration: 7600, delay: 1400 },
  { left: '62%', size: 14, duration: 6900, delay: 700 },
  { left: '84%', size: 10, duration: 8200, delay: 2200 },
];

/**
 * Serene, low-opacity floating crimson micro-droplets for ambient depth.
 */
export const FloatingDroplets: React.FC = () => {
  const { colors, isDark } = useTheme();
  const anims = useRef(DROPLETS.map(() => new Animated.Value(0))).current;

  useEffect(() => {
    const loops = anims.map((val, idx) => {
      const cfg = DROPLETS[idx];
      const loop = Animated.loop(
        Animated.sequence([
          Animated.delay(cfg.delay),
          Animated.timing(val, {
            toValue: 1,
            duration: cfg.duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return loop;
    });
    return () => loops.forEach((l) => l.stop());
  }, [anims]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {DROPLETS.map((d, idx) => {
        const val = anims[idx];
        const translateY = val.interpolate({
          inputRange: [0, 1],
          outputRange: [420, -60],
        });
        const opacity = val.interpolate({
          inputRange: [0, 0.2, 0.8, 1],
          outputRange: [0, isDark ? 0.18 : 0.12, isDark ? 0.14 : 0.1, 0],
        });
        return (
          <Animated.View
            key={idx}
            style={{
              position: 'absolute',
              left: d.left as `${number}%`,
              width: d.size,
              height: d.size,
              backgroundColor: colors.crimson,
              borderTopLeftRadius: 1.5,
              borderTopRightRadius: d.size / 2,
              borderBottomLeftRadius: d.size / 2,
              borderBottomRightRadius: d.size / 2,
              opacity,
              transform: [{ translateY }, { rotate: '45deg' }],
            }}
          />
        );
      })}
    </View>
  );
};
