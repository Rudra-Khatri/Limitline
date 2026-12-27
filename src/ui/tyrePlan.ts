import { strategies, type TyrePlan } from '../sim/tyrePlan';

const colors = {soft:'#ff575c',medium:'#ffda43',hard:'#f7fbff',inter:'#54d585',wet:'#59adff'};
const names = {soft:'Soft',medium:'Medium',hard:'Hard',inter:'Inter',wet:'Wet'};

export function raceStrategy(wetness:number, laps:number, host?:HTMLElement|null) {
  const plans = strategies(wetness,laps);
  const key = 'limitline.strategy.gt.'+plans[0].start+'.'+laps;
  let index = 0;
  let saved:number[] = [];
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (value && Number.isInteger(value.index) && plans[value.index] && Array.isArray(value.laps)) {
      index=value.index;
      saved=value.laps;
    }
  } catch { /* Private browsing can disable storage. */ }
  const result:TyrePlan = {...plans[index]};
  result.stops.forEach((stop,i)=>{
    const lap=saved[i];
    if (Number.isInteger(lap) && lap>(result.stops[i-1]?.lap ?? 0) && lap<laps-result.stops.length+i+1) stop.lap=lap;
    else if (i && stop.lap<=result.stops[i-1].lap) stop.lap=result.stops[i-1].lap+1;
  });
  if (!host) return result;
  const save = () => {
    try { localStorage.setItem(key,JSON.stringify({index,laps:result.stops.map(s=>s.lap)})); } catch { /* Session only. */ }
  };
  const render = () => {
    host.replaceChildren();
    const select = (label:string,values:string[],selected:number,change:(i:number)=>void) => {
      const field=document.createElement('label'), control=document.createElement('select');
      field.textContent=label;
      for (const text of values) control.add(new Option(text));
      control.selectedIndex=selected;
      control.onchange=()=>{ change(control.selectedIndex); save(); render(); host.querySelectorAll('select')[fieldIndex]?.focus({preventScroll:true}); };
      const fieldIndex=host.children.length;
      field.append(control);
      host.append(field);
    };
    select('Tyre strategy',plans.map(p=>[names[p.start],...p.stops.map(s=>names[s.compound])].join(' → ')+
      (p.stops.length?'':' · No stop')),index,i=>{index=i;Object.assign(result,plans[i]);});
    result.stops.forEach((stop,i)=>{
      const min=(result.stops[i-1]?.lap ?? 0)+1, max=(result.stops[i+1]?.lap ?? laps)-1;
      select('Box '+(i+1),Array.from({length:max-min+1},(_,j)=>'Lap '+(min+j)),stop.lap-min,j=>stop.lap=min+j);
    });
    const chart=document.createElement('div');
    chart.className='strategy-stints';
    for (const [i,tyre] of [result.start,...result.stops.map(s=>s.compound)].entries()) {
      const stint=document.createElement('span');
      const length=(result.stops[i]?.lap ?? laps)-(result.stops[i-1]?.lap ?? 0);
      stint.style.flex=String(length);
      stint.style.borderColor=colors[tyre];
      stint.textContent=names[tyre][0]+' · '+length;
      stint.title=names[tyre]+' · '+length+(length===1?' lap':' laps');
      chart.append(stint);
    }
    const help=document.createElement('small');
    help.textContent=result.stops.length?'Drive into the pits on the crew’s call. You can change tyres from the HUD.':'No scheduled stop. Call the crew from the HUD if needed.';
    host.append(chart,help);
  };
  render();
  return result;
}
