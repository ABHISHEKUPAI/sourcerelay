"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";

import { Button } from "@/components/ui/button";

interface VoiceRecorderButtonProps {
  onRecordingComplete: (file: File, languageHint: string) => Promise<void> | void;
  disabled?: boolean;
  defaultLanguage?: string;
  idleLabel?: string;
  showLanguageSelect?: boolean;
}

const VOICE_LANGUAGE_OPTIONS = [
  { value: "unknown", label: "Auto / Hinglish" },
  { value: "en-IN", label: "English (India)" },
  { value: "hi-IN", label: "Hindi (हिन्दी)" },
  { value: "ta-IN", label: "Tamil (தமிழ்)" },
  { value: "gu-IN", label: "Gujarati (ગુજરાતી)" },
  { value: "ml-IN", label: "Malayalam (മലയാളം)" },
];

function encodeWavFromAudioBuffer(buffer: AudioBuffer): Blob {
  const numChannels = 1;
  const sampleRate = buffer.sampleRate;
  const channelData = buffer.getChannelData(0);
  const length = channelData.length;
  const wavBuffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(wavBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, length * 2, true);

  let offset = 44;
  for (let i = 0; i < length; i += 1) {
    const sample = Math.max(-1, Math.min(1, channelData[i]));
    view.setInt16(
      offset,
      sample < 0 ? sample * 0x8000 : sample * 0x7fff,
      true
    );
    offset += 2;
  }

  return new Blob([wavBuffer], { type: "audio/wav" });
}

async function convertBlobToWavFile(
  blob: Blob,
  baseName: string
): Promise<File> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx({ sampleRate: 16000 });
      try {
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
        const wavBlob = encodeWavFromAudioBuffer(decoded);
        return new File([wavBlob], `${baseName}.wav`, { type: "audio/wav" });
      } finally {
        void ctx.close();
      }
    }
  } catch {
    // Fall back to original MediaRecorder mimeType if AudioContext decode fails
  }

  const ext = blob.type.includes("ogg") ? "ogg" : "webm";
  return new File([blob], `${baseName}.${ext}`, {
    type: blob.type || "audio/webm",
  });
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function VoiceRecorderButton({
  onRecordingComplete,
  disabled = false,
  defaultLanguage = "unknown",
  idleLabel = "Record Voice",
  showLanguageSelect = true,
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [languageHint, setLanguageHint] = useState(defaultLanguage);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const cancelledRef = useRef<boolean>(false);

  useEffect(() => {
    setLanguageHint(defaultLanguage);
  }, [defaultLanguage]);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  };

  const handleStart = async () => {
    setMicError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMicError("Live microphone recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")
          ? "audio/ogg;codecs=opus"
          : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const recordedBlob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        stopStream();
        setRecording(false);

        if (wasCancelled || recordedBlob.size === 0) {
          return;
        }

        setProcessing(true);
        void (async () => {
          try {
            const stamp = new Date()
              .toISOString()
              .replace(/[:.]/g, "-")
              .slice(0, 19);
            const audioFile = await convertBlobToWavFile(
              recordedBlob,
              `live_voice_${stamp}`
            );
            await onRecordingComplete(audioFile, languageHint);
          } catch (err) {
            setMicError(
              err instanceof Error ? err.message : "Failed to process recording"
            );
          } finally {
            setProcessing(false);
            setElapsedSeconds(0);
          }
        })();
      };

      mediaRecorderRef.current = recorder;
      setElapsedSeconds(0);
      recorder.start(250);
      setRecording(true);
    } catch (err) {
      stopStream();
      setMicError(
        err instanceof Error
          ? err.message
          : "Microphone access was denied. Please allow mic permissions."
      );
    }
  };

  const handleStopAndSend = () => {
    cancelledRef.current = false;
    mediaRecorderRef.current?.stop();
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    mediaRecorderRef.current?.stop();
    setElapsedSeconds(0);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {!recording ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || processing}
              onClick={() => void handleStart()}
              className="border-primary/40 bg-secondary/45 text-foreground hover:bg-secondary"
            >
              <Mic className="size-3.5 text-primary" />
              {processing ? "Sending to Saaras v4..." : idleLabel}
            </Button>
            {showLanguageSelect && (
              <select
                aria-label="Voice recording language"
                value={languageHint}
                disabled={disabled || processing}
                onChange={(e) => setLanguageHint(e.target.value)}
                className="h-8 rounded-lg border border-border bg-card px-2 text-xs text-foreground outline-none focus:border-primary"
              >
                {VOICE_LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
          </>
        ) : (
          <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50/80 px-3 py-2 dark:border-rose-800 dark:bg-rose-950/40">
            <div className="flex items-center gap-2">
              <span className="relative flex size-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#c9252c] opacity-75" />
                <span className="relative inline-flex size-2.5 rounded-full bg-[#c9252c]" />
              </span>
              <span className="font-mono text-xs font-semibold text-[#c9252c]">
                REC {formatTimer(elapsedSeconds)}
              </span>
              <span className="text-xs text-muted-foreground">
                Speak EN / HI / TA / GU…
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="destructive"
                onClick={handleStopAndSend}
              >
                <Square className="size-3 fill-current" />
                Stop &amp; Send
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={handleCancel}
                aria-label="Cancel recording"
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {micError && (
        <p className="text-[11px] text-[#c9252c]">{micError}</p>
      )}
    </div>
  );
}
