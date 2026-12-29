import "./fonts";
import { Composition, registerRoot } from "remotion";
import { Reel } from "./Reel";
import { StandIn } from "./StandIn";
import { buildTimeline, SIZES } from "./timing";
import { samples } from "./samples";

const s = samples["vertical-speech"];
registerRoot(() => (
  <>
    <Composition id="Reel" component={Reel} width={1080} height={1920} fps={30} durationInFrames={270}
      defaultProps={{ ...s, src: "", templateId: "explainer" }}
      calculateMetadata={({ props }) => ({ durationInFrames: Math.max(1, buildTimeline(props).frames), ...SIZES[props.format ?? "9:16"] })} />
    <Composition id="StandInVertical" component={StandIn} width={1080} height={1920} fps={30} durationInFrames={270} />
    <Composition id="StandInWide" component={StandIn} width={1920} height={1080} fps={30} durationInFrames={270} />
  </>
));
