import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';

let audio: AudioContext | undefined;
export function primeSound() {
  try {
    audio ??= new AudioContext();
    void audio.resume().catch(() => undefined);
  } catch {
    /* Audio is optional. */
  }
}
function chime() {
  if (!audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  [523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) => {
    const oscillator = audio!.createOscillator();
    const gain = audio!.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start + i * 0.085);
    gain.gain.linearRampToValueAtTime(0.045, start + i * 0.085 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.085 + 0.5);
    oscillator.connect(gain);
    gain.connect(audio!.destination);
    oscillator.start(start + i * 0.085);
    oscillator.stop(start + i * 0.085 + 0.52);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  });
}
export function Celebration({
  title,
  description,
  animated,
  sound,
  onClose,
}: {
  title: string;
  description: string;
  animated: boolean;
  sound: boolean;
  onClose: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (sound) chime();
  }, [sound]);
  useEffect(() => {
    if (hovered || focused) return;
    const timer = setTimeout(onClose, 6500);
    return () => clearTimeout(timer);
  }, [onClose, hovered, focused]);
  return (
    <div className={`celebration ${animated ? 'animated' : ''}`}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
      {animated && (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: 18 }, (_, i) => (
            <i
              key={i}
              style={{
                left: `${i * 5.6}%`,
                animationDelay: `${(i % 5) * 0.12}s`,
                background: ['var(--confetti-accent)', 'var(--confetti-mint)', 'var(--confetti-gold)', 'var(--confetti-pink)'][i % 4],
                transform: `rotate(${i * 27}deg)`,
              }}
            />
          ))}
        </div>
      )}
      <span className="celebration-icon">
        <Sparkles size={25} />
      </span>
      <div role="status">

        <strong className="celebration-title">{title}</strong>
        <p>{description}</p>
      </div>
      <button className="icon-button" aria-label="Dismiss achievement" onClick={onClose}>
        <X size={17} />
      </button>
    </div>
  );
}
