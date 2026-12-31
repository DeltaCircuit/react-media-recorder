import type { IMediaRecorder } from "extendable-media-recorder";
import { ReactElement, useCallback, useEffect, useRef, useState } from "react";

// extendable-media-recorder and its WAV encoder start Web Workers when they're
// imported, which crashes server-side rendering ("Worker is not defined"), so
// they're loaded lazily in the browser. The loaded module is kept here so that
// startRecording can build the recorder in the same tick once it has loaded.
let extendableMediaRecorder: typeof import("extendable-media-recorder") | null =
    null;

const loadExtendableMediaRecorder = async () => {
  if (!extendableMediaRecorder) {
    extendableMediaRecorder = await import("extendable-media-recorder");
  }
  return extendableMediaRecorder;
};

export type ReactMediaRecorderRenderProps = {
  error: string;
  muteAudio: () => void;
  unMuteAudio: () => void;
  startRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopRecording: () => void;
  mediaBlobUrl: undefined | string;
  status: StatusMessages;
  isAudioMuted: boolean;
  previewStream: MediaStream | null;
  previewAudioStream: MediaStream | null;
  clearBlobUrl: () => void;
};

export type ReactMediaRecorderHookProps = {
  audio?: boolean | MediaTrackConstraints;
  video?: boolean | MediaTrackConstraints;
  screen?: boolean;
  selfBrowserSurface?: SelfBrowserSurface;
  preferCurrentTab?: PreferCurrentTab,
  onStop?: (blobUrl: string, blob: Blob) => void;
  onStart?: () => void;
  blobPropertyBag?: BlobPropertyBag;
  mediaRecorderOptions?: MediaRecorderOptions | undefined;
  customMediaStream?: MediaStream | null;
  stopStreamsOnStop?: boolean;
  askPermissionOnMount?: boolean;
};
export type ReactMediaRecorderProps = ReactMediaRecorderHookProps & {
  render: (props: ReactMediaRecorderRenderProps) => ReactElement;
};

/**
 * Experimental (optional).
 * An enumerated value specifying whether the browser should allow the user to select the current tab for capture.
 * This helps to avoid the "infinite hall of mirrors" effect experienced when a video conferencing app inadvertently shares its own display.
 * Possible values are include, which hints that the browser should include the current tab in the choices offered for capture,
 * and exclude, which hints that it should be excluded.
 * A default value is not mandated by the spec.
 * See specs at: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia#selfbrowsersurface
 */
export type SelfBrowserSurface = undefined | 'include' | 'exclude';

/**
 * Experimental (optional).
 * A boolean; a value of true instructs the browser to offer the current tab as the most prominent capture source, i.e. as a separate "This Tab" option in the "Choose what to share" options presented to the user.
 * This is useful as many app types generally just want to share the current tab.
 * See specs at: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia#prefercurrenttab
 */
export type PreferCurrentTab = true | false;

export type StatusMessages =
    | "media_aborted"
    | "permission_denied"
    | "no_specified_media_found"
    | "media_in_use"
    | "invalid_media_constraints"
    | "no_constraints"
    | "recorder_error"
    | "idle"
    | "acquiring_media"
    | "delayed_start"
    | "recording"
    | "stopping"
    | "stopped"
    | "paused";

export enum RecorderErrors {
  AbortError = "media_aborted",
  NotAllowedError = "permission_denied",
  NotFoundError = "no_specified_media_found",
  NotReadableError = "media_in_use",
  OverconstrainedError = "invalid_media_constraints",
  TypeError = "no_constraints",
  NONE = "",
  NO_RECORDER = "recorder_error",
}

export function useReactMediaRecorder({
  audio = true,
  video = false,
  selfBrowserSurface = undefined,
  preferCurrentTab = false,
  onStop = () => null,
  onStart = () => null,
  blobPropertyBag,
  screen = false,
  mediaRecorderOptions = undefined,
  customMediaStream = null,
  stopStreamsOnStop = true,
  askPermissionOnMount = false,
}: ReactMediaRecorderHookProps): ReactMediaRecorderRenderProps {
  const mediaRecorder = useRef<IMediaRecorder | null >(null);
  const mediaChunks = useRef<Blob[]>([]);
  const mediaStream = useRef<MediaStream | null>(null);
  // Calls made while startRecording waits for the import, to run once it started
  const pendingControls = useRef<(() => void)[] | null>(null);
  const [status, setStatus] = useState<StatusMessages>("idle");
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(false);
  const [mediaBlobUrl, setMediaBlobUrl] = useState<string | undefined>(
      undefined
  );
  const [error, setError] = useState<keyof typeof RecorderErrors>("NONE");
  const [init, setInit] = useState(false);

  useEffect(() => {
    // avoid re-registering the encoder
    if (init) {
      return;
    }

    const setup = async () => {
      try {
        const { register } = await loadExtendableMediaRecorder();
        const { connect } = await import("extendable-media-recorder-wav-encoder");
        await register(await connect());
      } catch (e) {
        //
      }
    };

    setup();
    setInit(true);
  }, []);

  const getMediaStream = useCallback(async () => {
    setStatus("acquiring_media");
    const requiredMedia: MediaStreamConstraints = {
      audio: typeof audio === "boolean" ? !!audio : audio,
      video: typeof video === "boolean" ? !!video : video,
    };
    try {
      if (customMediaStream) {
        mediaStream.current = customMediaStream;
      } else if (screen) {
        const stream = (await window.navigator.mediaDevices.getDisplayMedia({
          video: video || true,
          // @ts-ignore experimental feature, useful for Chrome
          selfBrowserSurface,
          preferCurrentTab
        })) as MediaStream;
        stream.getVideoTracks()[0].addEventListener("ended", () => {
          stopRecording();
        });
        if (audio) {
          const audioStream = await window.navigator.mediaDevices.getUserMedia({
            audio,
          });

          audioStream
              .getAudioTracks()
              .forEach((audioTrack) => stream.addTrack(audioTrack));
        }
        mediaStream.current = stream;
      } else {
        const stream = await window.navigator.mediaDevices.getUserMedia(
            requiredMedia
        );
        mediaStream.current = stream;
      }
      setStatus("idle");
    } catch (error: any) {
      setError(error.name);
      setStatus("idle");
    }
  }, [audio, video, screen]);

  useEffect(() => {
    if (!window.MediaRecorder) {
      throw new Error("Unsupported Browser");
    }

    if (screen) {
      if (!window.navigator.mediaDevices.getDisplayMedia) {
        throw new Error("This browser doesn't support screen capturing");
      }
    }

    const checkConstraints = (mediaType: MediaTrackConstraints) => {
      const supportedMediaConstraints =
          navigator.mediaDevices.getSupportedConstraints();
      const unSupportedConstraints = Object.keys(mediaType).filter(
          (constraint) =>
              !(supportedMediaConstraints as { [key: string]: any })[constraint]
      );

      if (unSupportedConstraints.length > 0) {
        console.error(
            `The constraints ${unSupportedConstraints.join(
                ","
            )} doesn't support on this browser. Please check your ReactMediaRecorder component.`
        );
      }
    };

    if (typeof audio === "object") {
      checkConstraints(audio);
    }
    if (typeof video === "object") {
      checkConstraints(video);
    }

    if (mediaRecorderOptions && mediaRecorderOptions.mimeType) {
      if (!MediaRecorder.isTypeSupported(mediaRecorderOptions.mimeType)) {
        console.error(
            `The specified MIME type you supplied for MediaRecorder doesn't support this browser`
        );
      }
    }

    if (!mediaStream.current && askPermissionOnMount) {
      getMediaStream();
    }

    return () => {
      if (mediaStream.current) {
        const tracks = mediaStream.current.getTracks();
        tracks.forEach((track) => track.clone().stop());
      }
    };
  }, [
    audio,
    screen,
    video,
    getMediaStream,
    mediaRecorderOptions,
    askPermissionOnMount,
  ]);

  // Media Recorder Handlers

  const startRecording = async () => {
    setError("NONE");
    if (!mediaStream.current) {
      await getMediaStream();
    }
    if (mediaStream.current) {
      const isStreamEnded = mediaStream.current
          .getTracks()
          .some((track) => track.readyState === "ended");
      if (isStreamEnded) {
        await getMediaStream();
      }

      // User blocked the permissions (getMediaStream errored out)
      if (!mediaStream.current.active) {
        return;
      }
      if (pendingControls.current) {
        // Another call is already starting: only start again if it was stopped
        pendingControls.current.push(() => {
          if (mediaRecorder.current?.state === "inactive") {
            startRecording();
          }
        });
        return;
      }
      // Already loaded on mount, so this normally doesn't wait.
      let controls: (() => void)[] = [];
      if (!extendableMediaRecorder) {
        controls = pendingControls.current = [];
        try {
          await loadExtendableMediaRecorder();
        } finally {
          pendingControls.current = null;
        }
      }
      const { MediaRecorder: ExtendableMediaRecorder } =
          extendableMediaRecorder!;
      mediaRecorder.current = new ExtendableMediaRecorder(
          mediaStream.current,
          mediaRecorderOptions || undefined
      );
      mediaRecorder.current.ondataavailable = onRecordingActive;
      mediaRecorder.current.onstop = onRecordingStop;
      mediaRecorder.current.onstart = onRecordingStart;
      mediaRecorder.current.onerror = () => {
        setError("NO_RECORDER");
        setStatus("idle");
      };
      mediaRecorder.current.start();
      setStatus("recording");
      controls.forEach((control) => control());
    }
  };

  const onRecordingActive = ({ data }: BlobEvent) => {
    mediaChunks.current.push(data);
  };

  const onRecordingStart = () => {
    onStart();
  };

  const onRecordingStop = () => {
    const [chunk] = mediaChunks.current;
    const blobProperty: BlobPropertyBag = Object.assign(
        { type: chunk.type },
        blobPropertyBag || (video ? { type: "video/mp4" } : { type: "audio/wav" })
    );
    const blob = new Blob(mediaChunks.current, blobProperty);
    const url = URL.createObjectURL(blob);
    setStatus("stopped");
    setMediaBlobUrl(url);
    onStop(url, blob);
  };

  const muteAudio = (mute: boolean) => {
    setIsAudioMuted(mute);
    if (mediaStream.current) {
      mediaStream.current
          .getAudioTracks()
          .forEach((audioTrack) => (audioTrack.enabled = !mute));
    }
  };

  const pauseRecording = () => {
    if (pendingControls.current) {
      pendingControls.current.push(pauseRecording);
      return;
    }
    if (mediaRecorder.current && mediaRecorder.current.state === "recording") {
      setStatus("paused");
      mediaRecorder.current.pause();
    }
  };
  const resumeRecording = () => {
    if (pendingControls.current) {
      pendingControls.current.push(resumeRecording);
      return;
    }
    if (mediaRecorder.current && mediaRecorder.current.state === "paused") {
      setStatus("recording");
      mediaRecorder.current.resume();
    }
  };

  const stopRecording = () => {
    if (pendingControls.current) {
      pendingControls.current.push(stopRecording);
      return;
    }
    if (mediaRecorder.current) {
      if (mediaRecorder.current.state !== "inactive") {
        setStatus("stopping");
        mediaRecorder.current.stop();
        if (stopStreamsOnStop) {
          mediaStream.current &&
          mediaStream.current.getTracks().forEach((track) => track.stop());
        }
        mediaChunks.current = [];
      }
    }
  };

  return {
    error: RecorderErrors[error],
    muteAudio: () => muteAudio(true),
    unMuteAudio: () => muteAudio(false),
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    mediaBlobUrl,
    status,
    isAudioMuted,
    previewStream: mediaStream.current
        ? new MediaStream(mediaStream.current.getVideoTracks())
        : null,
    previewAudioStream: mediaStream.current
        ? new MediaStream(mediaStream.current.getAudioTracks())
        : null,
    clearBlobUrl: () => {
      if (mediaBlobUrl) {
        URL.revokeObjectURL(mediaBlobUrl);
      }
      setMediaBlobUrl(undefined);
      setStatus("idle");
    },
  };
}

export const ReactMediaRecorder = (props: ReactMediaRecorderProps) =>
    props.render(useReactMediaRecorder(props));
