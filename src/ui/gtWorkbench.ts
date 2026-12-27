import { GT_BASELINE, GT_RESPONSE as live, GT_TRANSIENT, type Calibration } from '../physics/gtResponse';

const ranges: Partial<Record<keyof Calibration, [number,number,number]>> = {
  keyApplyHz:[5,24,0.1], keyReturnHz:[15,60,1], keyReverseHz:[15,60,1],
  rackApplyHz:[8,32,1], rackReturnHz:[15,60,1], rackReverseHz:[15,60,1],
  analogApplyHz:[8,32,1], analogReturnHz:[10,45,1], analogReverseHz:[10,45,1],
  relaxationM:[0.2,0.8,0.005], loadRelaxationM:[0,0.3,0.01],
  lateralStiffness:[8,16,0.1], yawInertiaScale:[0.85,1.5,0.01],
  springScale:[0.7,1.3,0.01], damperScale:[0.7,1.5,0.01], barScale:[0.5,1.5,0.01],
  footprintM:[0,0.4,0.01],
  cameraLateral:[6,40,1], cameraLongitudinal:[6,40,1], cameraVertical:[3,24,1],
  cameraYaw:[6,40,1], cameraPitch:[6,40,1], cameraRoll:[6,40,1],
  cameraInertia:[0,2,0.05], cameraVelocity:[0,0.6,0.01], steeringLean:[0,0.06,0.001],
};
const panel = document.createElement('details');
panel.style.cssText = 'position:fixed;right:10px;top:10px;z-index:2147483647;background:#101722ef;color:white;padding:10px;font:12px monospace;max-height:85vh;overflow:auto;pointer-events:auto';
panel.innerHTML = '<summary>GT3 calibration</summary><p>Rates in 1/s · lengths in m</p>';
const actions = document.createElement('div');
panel.append(actions);
const fields = document.createElement('fieldset');
panel.append(fields);
let draft = {...live};
const refresh: Array<()=>void> = [];
for (const key of Object.keys(ranges) as (keyof Calibration)[]) {
  const row = document.createElement('label');
  row.style.cssText='display:grid;grid-template-columns:145px 105px 48px;align-items:center;margin:5px 0';
  const slider = document.createElement('input');
  slider.type='range';
  [slider.min,slider.max,slider.step]=ranges[key]!.map(String);
  const value = document.createElement('output');
  row.append(key,slider,value);
  fields.append(row);
  slider.oninput=()=>{
    draft[key]=live[key]=slider.valueAsNumber;
    value.value=slider.value;
  };
  refresh.push(()=>{ value.value=slider.value=String(live[key]); });
}
function select(baseline=false) {
  fields.disabled=baseline;
  Object.assign(live,baseline ? GT_BASELINE : draft);
  panel.querySelector('summary')!.textContent='GT3 calibration · '+(baseline?'A baseline':'B custom');
  refresh.forEach(update=>update());
}
function button(label:string, action:()=>void) {
  const b=document.createElement('button');
  b.textContent=label;
  b.onclick=action;
  actions.append(b);
}
button('A baseline',()=>select(true));
button('B custom',()=>select());
button('Reset B',()=>{draft={...GT_TRANSIENT}; select();});
button('Export',()=>{
  const link=document.createElement('a');
  link.download='gt-calibration.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(live,null,2)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
});
select();
document.body.append(panel);
