// Runs in the browser: mounts the hook with a live customMediaStream and makes
// the given calls in the first effect, before the recorder package has loaded.
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { useReactMediaRecorder } from "../lib";

window.runOnMount = async (calls) => {
  const result = { nativeStarts: 0, onStop: 0 };
  const { start } = MediaRecorder.prototype;
  MediaRecorder.prototype.start = function (...args) {
    result.nativeStarts++;
    return start.apply(this, args);
  };

  const { stream } = new AudioContext().createMediaStreamDestination();
  const Recorder = () => {
    const recorder = useReactMediaRecorder({
      customMediaStream: stream,
      askPermissionOnMount: true,
      onStop: () => result.onStop++,
    });
    result.status = recorder.status;
    useEffect(() => calls.forEach((call) => recorder[call]()), []);
    return null;
  };
  createRoot(document.body).render(<Recorder />);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  return { ...result, track: stream.getTracks()[0].readyState };
};
