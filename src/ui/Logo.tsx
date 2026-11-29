import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient as SvgLinearGradient,
  Path,
  Polyline,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

export function Logo({ size = 84 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} viewBox="0 0 512 512">
        <Defs>
          <RadialGradient id="bgGrad" cx="50%" cy="38%" r="65%">
            <Stop offset="0%" stopColor="#1e245c" />
            <Stop offset="55%" stopColor="#0d1136" />
            <Stop offset="100%" stopColor="#06081c" />
          </RadialGradient>
          <RadialGradient id="ambientGlow" cx="50%" cy="44%" r="38%">
            <Stop offset="0%" stopColor="#ffcf66" stopOpacity="0.42" />
            <Stop offset="55%" stopColor="#d4952a" stopOpacity="0.14" />
            <Stop offset="100%" stopColor="#06081c" stopOpacity="0" />
          </RadialGradient>
          <SvgLinearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#fff4c2" />
            <Stop offset="28%" stopColor="#e8b84b" />
            <Stop offset="55%" stopColor="#ffdf80" />
            <Stop offset="80%" stopColor="#b87d1e" />
            <Stop offset="100%" stopColor="#f5d178" />
          </SvgLinearGradient>
          <SvgLinearGradient id="textGold" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#fff3bd" />
            <Stop offset="45%" stopColor="#e6b64c" />
            <Stop offset="100%" stopColor="#a66e17" />
          </SvgLinearGradient>
          <SvgLinearGradient id="crimsonSilk" x1="10%" y1="0%" x2="90%" y2="100%">
            <Stop offset="0%" stopColor="#ff3355" />
            <Stop offset="35%" stopColor="#b80f30" />
            <Stop offset="70%" stopColor="#6e051a" />
            <Stop offset="100%" stopColor="#3b020d" />
          </SvgLinearGradient>
          <SvgLinearGradient id="blueSilk" x1="0%" y1="100%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#0a1647" />
            <Stop offset="40%" stopColor="#1e429f" />
            <Stop offset="70%" stopColor="#4d82f3" />
            <Stop offset="100%" stopColor="#142b73" />
          </SvgLinearGradient>
          <SvgLinearGradient id="orangeSilk" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#ffb03b" />
            <Stop offset="45%" stopColor="#d95b12" />
            <Stop offset="85%" stopColor="#7a2404" />
            <Stop offset="100%" stopColor="#471201" />
          </SvgLinearGradient>
          <SvgLinearGradient id="silkShine" x1="0%" y1="0%" x2="100%" y2="0%">
            <Stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <Stop offset="50%" stopColor="#ffffff" stopOpacity="0.38" />
            <Stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </SvgLinearGradient>
          <ClipPath id="cloudClip">
            <Path d="M 150 286 C 106 286, 88 250, 102 218 C 112 196, 134 188, 152 190 C 158 148, 194 114, 248 114 C 296 114, 330 142, 340 180 C 374 178, 412 200, 412 238 C 412 268, 388 286, 358 286 Z" />
          </ClipPath>
        </Defs>

        <Rect x="20" y="20" width="472" height="472" rx="98" fill="url(#bgGrad)" stroke="url(#goldGrad)" strokeWidth="5.5" />
        <Ellipse cx="256" cy="210" rx="190" ry="120" fill="url(#ambientGlow)" />

        <G>
          <Path d="M 326 132 Q 374 138 394 184" fill="none" stroke="url(#goldGrad)" strokeWidth="1.8" opacity="0.85" />
          <Path d="M 342 122 Q 386 132 402 168" fill="none" stroke="url(#goldGrad)" strokeWidth="1" opacity="0.45" />
          <Circle cx="368" cy="144" r="6" fill="#fff6cc" />
          <Circle cx="394" cy="184" r="3" fill="#ffdf80" />
        </G>

        <G fill="#ffdf80" opacity="0.75">
          <Circle cx="122" cy="176" r="2" />
          <Circle cx="134" cy="166" r="2.2" />
          <Circle cx="146" cy="156" r="2.5" />
          <Circle cx="158" cy="146" r="2" />
          <Circle cx="114" cy="188" r="1.5" opacity="0.6" />
          <Circle cx="128" cy="184" r="1.8" opacity="0.6" />
          <Circle cx="140" cy="174" r="1.8" opacity="0.6" />
        </G>

        <G clipPath="url(#cloudClip)">
          <Rect x="85" y="105" width="340" height="190" fill="#0b0f29" />
          <Path d="M 85 105 L 318 105 C 258 176, 196 226, 85 246 Z" fill="url(#crimsonSilk)" />
          <Path d="M 95 212 C 165 198, 222 158, 278 110" fill="none" stroke="#36000a" strokeWidth="10" opacity="0.45" />
          <Path d="M 105 194 C 170 182, 225 148, 272 112" fill="none" stroke="url(#silkShine)" strokeWidth="6" />
          <Path d="M 145 162 C 190 150, 225 130, 255 112" fill="none" stroke="url(#silkShine)" strokeWidth="4" />

          <Path d="M 85 246 C 196 226, 258 176, 318 105 L 425 105 L 425 196 C 335 202, 272 254, 178 296 L 85 296 Z" fill="url(#blueSilk)" />
          <Path d="M 118 272 C 212 246, 282 194, 358 142" fill="none" stroke="#060f33" strokeWidth="12" opacity="0.5" />
          <Path d="M 142 262 C 228 234, 290 186, 355 148" fill="none" stroke="url(#silkShine)" strokeWidth="7" />
          <Path d="M 192 242 C 258 216, 310 180, 368 158" fill="none" stroke="url(#silkShine)" strokeWidth="4" />

          <Path d="M 178 296 C 272 254, 335 202, 425 196 L 425 296 Z" fill="url(#orangeSilk)" />
          <Path d="M 225 288 C 296 258, 352 230, 415 224" fill="none" stroke="#471201" strokeWidth="10" opacity="0.5" />
          <Path d="M 248 278 C 308 252, 358 226, 408 222" fill="none" stroke="url(#silkShine)" strokeWidth="6" />
          <Path d="M 285 284 C 335 266, 375 248, 412 246" fill="none" stroke="url(#silkShine)" strokeWidth="4" />

          <Path d="M 88 245 C 194 225, 256 175, 316 105" fill="none" stroke="#5c2a04" strokeWidth="18" opacity="0.85" />
          <Path d="M 88 245 C 194 225, 256 175, 316 105" fill="none" stroke="url(#goldGrad)" strokeWidth="14" />
          <Path d="M 88 245 C 194 225, 256 175, 316 105" fill="none" stroke="#7a3e08" strokeWidth="8" strokeDasharray="3 4" opacity="0.7" />
          <Path d="M 88 245 C 194 225, 256 175, 316 105" fill="none" stroke="#fff6cc" strokeWidth="2.5" strokeDasharray="2 5" />

          <Path d="M 178 296 C 272 254, 335 202, 422 196" fill="none" stroke="#5c2a04" strokeWidth="18" opacity="0.85" />
          <Path d="M 178 296 C 272 254, 335 202, 422 196" fill="none" stroke="url(#goldGrad)" strokeWidth="14" />
          <Path d="M 178 296 C 272 254, 335 202, 422 196" fill="none" stroke="#7a3e08" strokeWidth="8" strokeDasharray="3 4" opacity="0.7" />
          <Path d="M 178 296 C 272 254, 335 202, 422 196" fill="none" stroke="#fff6cc" strokeWidth="2.5" strokeDasharray="2 5" />
        </G>

        <Path
          d="M 150 286 C 106 286, 88 250, 102 218 C 112 196, 134 188, 152 190 C 158 148, 194 114, 248 114 C 296 114, 330 142, 340 180 C 374 178, 412 200, 412 238 C 412 268, 388 286, 358 286 Z"
          fill="none"
          stroke="url(#goldGrad)"
          strokeWidth="5"
        />
        <Path d="M 206 125 C 228 113, 266 112, 294 126" fill="none" stroke="#fff9db" strokeWidth="2.5" strokeLinecap="round" />

        <G stroke="url(#goldGrad)" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <Line x1="256" y1="286" x2="256" y2="342" />
          <Line x1="238" y1="286" x2="238" y2="326" />
          <Line x1="274" y1="286" x2="274" y2="326" />
          <Polyline points="216,286 216,308 196,322" />
          <Polyline points="296,286 296,308 316,322" />
          <Polyline points="196,286 196,298 176,308" opacity="0.7" />
          <Polyline points="316,286 316,298 336,308" opacity="0.7" />
        </G>

        <G fill="#fff2b8">
          <Circle cx="256" cy="346" r="4.5" />
          <Circle cx="238" cy="329" r="3" />
          <Circle cx="274" cy="329" r="3" />
          <Circle cx="194" cy="323" r="3" />
          <Circle cx="318" cy="323" r="3" />
          <Circle cx="174" cy="309" r="2" />
          <Circle cx="338" cy="309" r="2" />
        </G>

        <SvgText
          x="256"
          y="422"
          textAnchor="middle"
          fontSize="54"
          fontWeight="700"
          letterSpacing="1.5"
          fill="url(#textGold)"
        >
          Pattu Cloud
        </SvgText>
      </Svg>
    </View>
  );
}

/** 3-second centered animated splash sequence displayed at app startup. */
export function SplashAnimation() {
  const scale = useRef(new Animated.Value(0.84)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const glowScale = useRef(new Animated.Value(0.85)).current;
  const glowOpacity = useRef(new Animated.Value(0.25)).current;
  const ringScale = useRef(new Animated.Value(0.7)).current;
  const ringOpacity = useRef(new Animated.Value(0.65)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 550,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        damping: 14,
        stiffness: 110,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(glowScale, { toValue: 1.16, duration: 1350, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
            Animated.timing(glowOpacity, { toValue: 0.55, duration: 1350, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(glowScale, { toValue: 0.92, duration: 1350, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
            Animated.timing(glowOpacity, { toValue: 0.25, duration: 1350, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          ]),
        ])
      ),
      Animated.timing(ringScale, {
        toValue: 1.45,
        duration: 2400,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(ringOpacity, {
        toValue: 0,
        duration: 2400,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start();
  }, [scale, opacity, glowScale, glowOpacity, ringScale, ringOpacity]);

  return (
    <View style={{ flex: 1, backgroundColor: '#06081C', alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: 280,
          height: 280,
          borderRadius: 140,
          backgroundColor: 'rgba(232, 184, 75, 0.22)',
          opacity: glowOpacity,
          transform: [{ scale: glowScale }],
        }}
      />
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: 240,
          height: 240,
          borderRadius: 120,
          borderWidth: 2,
          borderColor: 'rgba(255, 223, 128, 0.5)',
          opacity: ringOpacity,
          transform: [{ scale: ringScale }],
        }}
      />
      <Animated.View style={{ alignItems: 'center', justifyContent: 'center', opacity, transform: [{ scale }] }}>
        <Logo size={210} />
      </Animated.View>
    </View>
  );
}
