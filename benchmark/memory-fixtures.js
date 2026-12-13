import { describePixels } from "../src/appearance.js";
const box=[.1,.15,.2,.4], moved=[.65,.15,.2,.4];
const descriptor=rgb=>describePixels(Uint8ClampedArray.from(Array.from({length:72},()=>[...rgb,255]).flat()),9,8,.5);
const red=descriptor([230,15,15]), blue=descriptor([15,15,230]);
const observation=(id,appearance,position=box,label="bottle")=>({truth:[{itemId:id,box:position}],detections:[{object:label,box:position,descriptor:appearance}]});
const empty={truth:[],detections:[]};
const shifted=[.29,.15,.2,.4];
const alternate={...red,hash:"1".repeat(32)+"0".repeat(32)};
const twins={truth:[{itemId:"B",box:moved},{itemId:"A",box}],detections:[
  {object:"bottle",box:moved,descriptor:red},{object:"bottle",box,descriptor:red}
]};
const hold=(f,n=8)=>Array.from({length:n},()=>f);
const sequence=(name,frames)=>({version:1,name,frames});
export const fixtures=[
  sequence("continuous-motion-jump",[...hold(observation("A",red)),...hold(observation("A",red,shifted))]),
  sequence("alternate-view-return",[...hold(observation("A",red)),...hold(observation("A",alternate)),...hold(empty,5),...hold(observation("A",alternate,moved))]),
  sequence("simultaneous-ambiguous-twins",[...hold(observation("A",red)),...hold(empty,5),...hold(twins)]),
  sequence("short-gap-return",[...hold(observation("A",red)),...hold(empty,1),...hold(observation("A",red,moved))]),
  sequence("same-item-return",[...hold(observation("A",red)),...hold(empty,5),...hold(observation("A",red,moved))]),
  sequence("different-color-replacement",[...hold(observation("A",red)),...hold(empty,5),...hold(observation("B",blue,moved))]),
  sequence("identical-appearance-replacement",[...hold(observation("A",red)),...hold(empty,5),...hold(observation("B",red,moved))]),
  sequence("same-item-label-change",[...hold(observation("A",red)),...hold(empty,5),...hold(observation("A",red,moved,"cup"))]),
  sequence("return-while-pending",[...hold(observation("A",red),3),...hold(empty,5),...hold(observation("A",red,moved))])
];
