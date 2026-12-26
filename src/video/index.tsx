import { Composition, registerRoot } from "remotion";
import { FPS, H, W } from "../plan";
import { totalFrames } from "../timeline";
import { Ad, type AdProps } from "./Ad";

registerRoot(() => (
  <Composition
    id="ad" component={Ad} fps={FPS} width={W} height={H} durationInFrames={1}
    defaultProps={{} as AdProps}
    calculateMetadata={({ props }) => ({ durationInFrames: totalFrames(props.plan) })}
  />
));
