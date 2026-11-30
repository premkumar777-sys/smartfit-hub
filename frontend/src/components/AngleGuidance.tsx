import { motion, AnimatePresence } from 'framer-motion';
import { Target, ArrowDown, RotateCcw } from 'lucide-react';

interface AngleGuidanceProps {
  exercise: string;
  phase: 'down' | 'up' | 'hold';
}

interface GuidanceData {
  title: string;
  angles: { label: string; value: string; icon: React.ReactNode }[];
  tips: string[];
}

/**
 * Visual angle guidance display
 * Shows instructional angle hints synchronized with animation
 * Does NOT calculate real user angles - purely instructional
 */
export function AngleGuidance({ exercise, phase }: AngleGuidanceProps) {
  const getGuidanceData = (): GuidanceData | null => {
    switch (exercise) {
      case 'squat':
      case 'legpress':
        return {
          title: 'Squat & Leg Form Guide',
          angles: [
            { label: 'Knee Angle', value: phase === 'down' ? '≈ 90°' : '≈ 180°', icon: <Target className="w-4 h-4" /> },
            { label: 'Hip Angle', value: phase === 'down' ? '≈ 90°' : '≈ 180°', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Back', value: 'Straight', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Keep knees aligned with toes',
            'Push hips back as you descend',
            'Keep chest up and core tight',
            'Drive through your heels',
          ],
        };
      case 'pushup':
      case 'chestfly':
        return {
          title: 'Chest & Push-up Form Guide',
          angles: [
            { label: 'Elbow Angle', value: phase === 'down' ? '≈ 90°' : '≈ 180°', icon: <Target className="w-4 h-4" /> },
            { label: 'Body Line', value: 'Straight', icon: <ArrowDown className="w-4 h-4" /> },
            { label: 'Core', value: 'Engaged', icon: <RotateCcw className="w-4 h-4" /> },
          ],
          tips: [
            'Hands slightly wider than shoulders',
            'Keep elbows at 45° from body',
            'Maintain straight line from head to heels',
            'Full stretch and squeeze at the top',
          ],
        };
      case 'bicep':
      case 'bicepCurl':
        return {
          title: 'Bicep Curl Form Guide',
          angles: [
            { label: 'Elbow Position', value: 'Fixed at side', icon: <Target className="w-4 h-4" /> },
            { label: 'Forearm Angle', value: phase === 'up' ? '≈ 30°' : '≈ 150°', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Wrist', value: 'Neutral', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Keep elbows pinned close to ribs',
            'Control the descent smoothly',
            'Squeeze peak contraction at the top',
            'Do not swing or use body momentum',
          ],
        };
      case 'overheadtriceps':
      case 'tricepext':
        return {
          title: 'Triceps Extension Guide',
          angles: [
            { label: 'Elbow Lock', value: 'Pointing forward', icon: <Target className="w-4 h-4" /> },
            { label: 'Forearm Angle', value: phase === 'down' ? '≈ 90°' : '≈ 180°', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Upper Arm', value: 'Vertical', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Keep elbows close to your temples',
            'Only move your forearms, isolate triceps',
            'Lock out fully at peak contraction',
            'Control the negative tempo',
          ],
        };
      case 'shoulderpress':
      case 'barshoulder':
      case 'totalshoulder':
        return {
          title: 'Shoulder Press Form Guide',
          angles: [
            { label: 'Elbow Flare', value: 'Slightly in front', icon: <Target className="w-4 h-4" /> },
            { label: 'Press Lockout', value: phase === 'up' ? '≈ 180°' : '≈ 90°', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Lower Back', value: 'Neutral Spine', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Press directly straight overhead',
            'Keep core and glutes engaged to protect back',
            'Lower weights to ear level before pressing up',
            'Breathe out as you drive upward',
          ],
        };
      case 'latpulls':
      case 'pullups':
        return {
          title: 'Back & Lat Pulldown Guide',
          angles: [
            { label: 'Torso Lean', value: '≈ 15° Back', icon: <Target className="w-4 h-4" /> },
            { label: 'Elbow Drive', value: phase === 'down' ? '≈ 70°' : '≈ 170°', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Shoulders', value: 'Depressed', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Pull the bar through your elbows into upper chest',
            'Pinch shoulder blades together at the bottom',
            'Avoid excessive rocking or leaning',
            'Control the bar on the way back up',
          ],
        };
      case 'abs':
        return {
          title: 'Core & Abs Form Guide',
          angles: [
            { label: 'Pelvis', value: 'Tucked', icon: <Target className="w-4 h-4" /> },
            { label: 'Contraction', value: 'Max Squeeze', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Neck', value: 'Neutral', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Breathe out forcefully as you contract your abs',
            'Keep lower back pressed down without arching',
            'Focus on slow, high-tension reps',
            'Do not pull with your neck or arms',
          ],
        };
      case 'idle':
        return null;
      default:
        return {
          title: 'Exercise Form Guide',
          angles: [
            { label: 'Form', value: 'Controlled', icon: <Target className="w-4 h-4" /> },
            { label: 'Tempo', value: '2s Down / 1s Up', icon: <RotateCcw className="w-4 h-4" /> },
            { label: 'Core', value: 'Braced', icon: <ArrowDown className="w-4 h-4" /> },
          ],
          tips: [
            'Maintain constant muscular tension throughout',
            'Follow the animated 3D tempo demonstrations',
            'Listen to the audio coaching cues',
            'Stay hydrated and breathe consistently',
          ],
        };
    }
  };

  const data = getGuidanceData();

  if (!data) {
    return (
      <div className="bg-card/80 backdrop-blur-sm rounded-xl p-6 border border-border">
        <p className="text-muted-foreground text-center">
          Select an exercise to see form guidance
        </p>
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={exercise}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        className="bg-card/80 backdrop-blur-sm rounded-xl p-6 border border-border space-y-4"
      >
        <h3 className="text-lg font-bold text-primary">{data.title}</h3>

        {/* Angle indicators */}
        <div className="grid grid-cols-3 gap-3">
          {data.angles.map((angle, index) => (
            <motion.div
              key={angle.label}
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: index * 0.1 }}
              className="bg-muted/50 rounded-lg p-3 text-center"
            >
              <div className="flex justify-center text-primary mb-1">
                {angle.icon}
              </div>
              <p className="text-xs text-muted-foreground">{angle.label}</p>
              <motion.p
                key={`${angle.label}-${angle.value}`}
                initial={{ scale: 1.2 }}
                animate={{ scale: 1 }}
                className="text-sm font-bold text-foreground"
              >
                {angle.value}
              </motion.p>
            </motion.div>
          ))}
        </div>

        {/* Tips */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground">Key Points:</p>
          <ul className="space-y-1">
            {data.tips.map((tip, index) => (
              <motion.li
                key={tip}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.3 + index * 0.1 }}
                className="text-sm text-muted-foreground flex items-start gap-2"
              >
                <span className="text-primary mt-1">•</span>
                {tip}
              </motion.li>
            ))}
          </ul>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
