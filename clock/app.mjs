import {DEFAULTS,validate,validZone,clockInfo} from './core.mjs?v=20261101';
import {COUNTRIES,ZONES} from './zones.mjs';
const $=s=>document.querySelector(s),key='fishydiy.world-clock.v1';
let config=structuredClone(DEFAULTS),draft,rows=[];
function notice(message){$('#notice').textContent=message;$('#notice').hidden=false;clearTimeout(notice.timer);notice.timer=setTimeout(()=>$('#notice').hidden=true,6500);}
try{const saved=localStorage.getItem(key);if(saved)config=validate(JSON.parse(saved));}catch{notice('Saved settings could not be loaded. Showing the default clocks.');}
const supported=ZONES.filter(validZone);
if(!supported.includes('Etc/UTC'))supported.push('Etc/UTC');
const options=document.createDocumentFragment();
for(const zone of supported){const option=document.createElement('option');option.value=zone;options.append(option);}$('#timezone-options').append(options);
function make(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function mount(){
  $('#clocks').replaceChildren();rows=config.cities.map(city=>{
    const row=make('section','clock'),country=COUNTRIES[city.zone];
    if(country){const flag=make('img','flag');flag.src=`assets/flags/${country.toLowerCase()}.png`;flag.alt='';flag.width=76;flag.height=76;flag.addEventListener('error',()=>flag.replaceWith(make('span','globe','◎')),{once:true});row.append(flag);}else row.append(make('span','globe','◎'));
    const info=make('div','location'),name=make('h2','location-name',city.name),detail=make('div','details');info.append(name,detail);
    const time=make('div','time'),hm=make('span'),seconds=make('span','time-seconds'),period=make('span','period');time.append(hm,seconds,period);row.append(info,time);$('#clocks').append(row);
    return {city,detail,hm,seconds,period};
  });tick();
}
function tick(){const date=new Date();for(const r of rows){const p=clockInfo(date,r.city.zone,config.reference,config.hour24);r.hm.textContent=`${p.hour}:${p.minute}`;r.seconds.textContent=config.seconds?`:${p.second}`:'';r.period.textContent=p.dayPeriod||'';r.period.hidden=!p.dayPeriod;const zone=make('abbr','zone-label',p.zoneLabel);zone.title=`${p.zoneName} (${r.city.zone})`;r.detail.replaceChildren(document.createTextNode(`${p.dateLabel} · `),zone,document.createTextNode(` · ${p.offset}`));if(p.delta)r.detail.append(make('span','day-delta',` · ${p.delta>0?'+':''}${p.delta} day${Math.abs(p.delta)>1?'s':''}`));}}
function drawFields(){
  const fields=$('#location-fields');fields.replaceChildren();draft.cities.forEach((city,index)=>{
    const row=make('div','field-row'),nameLabel=make('label','',`Location ${index+1}`),name=make('input');name.value=city.name;name.maxLength=48;name.required=true;name.autocomplete='off';name.addEventListener('input',()=>city.name=name.value);nameLabel.append(name);
    const zoneLabel=make('label','','Time zone'),zone=make('input');zone.value=city.zone;zone.required=true;zone.setAttribute('list','timezone-options');zone.autocomplete='off';zone.spellcheck=false;zone.placeholder='Search a city, e.g. Europe/Paris';zone.addEventListener('input',()=>city.zone=zone.value.trim());zoneLabel.append(zone);
    const remove=make('button','remove','−');remove.type='button';remove.setAttribute('aria-label',`Remove location ${index+1}`);remove.disabled=draft.cities.length===1;remove.addEventListener('click',()=>{draft.cities.splice(index,1);drawFields();});row.append(nameLabel,zoneLabel,remove);fields.append(row);
  });$('#add-location').disabled=draft.cities.length>=8;
}
function populate(){drawFields();$('#hour24').checked=draft.hour24;$('#seconds').checked=draft.seconds;const select=$('#reference-zone');select.replaceChildren();for(const zone of [...new Set([draft.reference,...supported])].sort()){const o=make('option','',zone.replaceAll('_',' '));o.value=zone;select.append(o);}select.value=draft.reference;$('#settings-error').textContent='';}
function open(){if($('#settings').open)return;draft=structuredClone(config);populate();$('#settings').showModal();}
function close(){$('#settings').close();$('#settings-button').focus();}
$('#settings-button').addEventListener('click',open);$('#close-settings').addEventListener('click',close);$('#cancel-settings').addEventListener('click',close);
$('#settings').addEventListener('cancel',event=>{event.preventDefault();close();});
$('#reset-defaults').addEventListener('click',()=>{draft=structuredClone(DEFAULTS);populate();});
$('#add-location').addEventListener('click',()=>{if(draft.cities.length<8){draft.cities.push({name:'New location',zone:'Etc/UTC'});drawFields();$('#location-fields').lastElementChild.querySelector('input').focus();}});
$('#settings-form').addEventListener('submit',event=>{event.preventDefault();try{const updated=validate({...draft,hour24:$('#hour24').checked,seconds:$('#seconds').checked,reference:$('#reference-zone').value});let stored=true;try{localStorage.setItem(key,JSON.stringify(updated));}catch{stored=false;}config=updated;mount();close();notice(stored?'Clock settings saved.':'Clocks updated for this visit. Browser storage is unavailable.');}catch(error){$('#settings-error').textContent=error.message;}});
async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else notice('Use your browser’s full-screen option on this device.');}catch{notice('Full screen is unavailable here. Try opening the clock in a separate browser tab.');}}
$('#fullscreen-button').addEventListener('click',fullscreen);
document.addEventListener('fullscreenchange',()=>{$('#fullscreen-button').firstChild.textContent=document.fullscreenElement?'Exit full screen ':'Full screen ';});
document.addEventListener('keydown',event=>{if($('#settings').open){if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();$('#settings-form').requestSubmit();}return;}if(event.key==='Escape'){event.preventDefault();open();return;}if(event.target.closest('input,textarea,select,button,a'))return;if(event.key.toLowerCase()==='f'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();fullscreen();}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
mount();setInterval(tick,250);
