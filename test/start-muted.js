// Browser regression for #115. Bundle this file with React 18, react-dom
// and the package's dependencies, then load it on localhost.
import React from "react";
import { createRoot } from "react-dom/client";
import { useReactMediaRecorder } from "../src";

const context = new AudioContext();
const destination = context.createMediaStreamDestination();
const tone = context.createOscillator();
tone.connect(destination);
tone.start();
const stream = destination.stream;
const [track] = stream.getAudioTracks();

function Recorder() {
  const { muteAudio, unMuteAudio, startRecording, stopRecording } =
    useReactMediaRecorder({
      customMediaStream: stream,
      stopStreamsOnStop: false,
      onStart() {
        if (track.enabled) throw new Error("Recording started with live audio");
        unMuteAudio();
        if (!track.enabled) throw new Error("Unmute failed during recording");
        stopRecording();
        tone.stop();
        track.stop();
        context.close();
        document.body.dataset.result = "pass";
      },
    });

  React.useEffect(() => {
    context.resume();
    muteAudio();
    startRecording();
  }, []);

  return null;
}

createRoot(document.body.appendChild(document.createElement("div"))).render(
  React.createElement(Recorder)
);
