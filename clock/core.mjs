export const DEFAULTS={hour24:true,seconds:true,reference:'America/New_York',cities:[{name:'Washington DC',zone:'America/New_York'},{name:'Abbey Wood (UK)',zone:'Europe/London'},{name:'Perth (AUS)',zone:'Australia/Perth'},{name:'Yokosuka (JP)',zone:'Asia/Tokyo'},{name:'Canberra (AUS)',zone:'Australia/Sydney'}]};
export function validZone(zone){try{new Intl.DateTimeFormat('en',{timeZone:zone});return typeof zone==='string'&&zone.length>0;}catch{return false;}}
export function validate(value){
  if(!value||!Array.isArray(value.cities)||value.cities.length<1||value.cities.length>8)throw Error('Choose between one and eight locations.');
  const cities=value.cities.map((c,i)=>{if(typeof c.name!=='string'||!c.name.trim()||c.name.trim().length>48)throw Error(`Location ${i+1} needs a name of 1–48 characters.`);if(!validZone(c.zone))throw Error(`Choose a valid time zone for ${c.name}.`);return {name:c.name.trim(),zone:c.zone};});
  if(!validZone(value.reference))throw Error('Choose a valid reference time zone.');
  return {hour24:value.hour24!==false,seconds:value.seconds!==false,reference:value.reference,cities};
}
const cache=new Map();
function formatter(zone,options,locale='en-GB'){const key=JSON.stringify([zone,options,locale]);if(!cache.has(key))cache.set(key,new Intl.DateTimeFormat(locale,{timeZone:zone,...options}));return cache.get(key);}
export function dayNumber(date,zone){const p=Object.fromEntries(formatter(zone,{year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(p=>[p.type,p.value]));return Date.UTC(+p.year,+p.month-1,+p.day)/86400000;}
export function clockInfo(date,zone,reference,hour24=true){
  const parts=Object.fromEntries(formatter(zone,{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:hour24?'h23':'h12'}).formatToParts(date).map(p=>[p.type,p.value]));
  const dateLabel=formatter(zone,{weekday:'short',day:'2-digit',month:'short'}).format(date);
  const offset=formatter(zone,{timeZoneName:'longOffset'}).formatToParts(date).find(p=>p.type==='timeZoneName').value.replace('GMT','UTC').replace('UTC+00:00','UTC');
  const canonical=formatter(zone,{}).resolvedOptions().timeZone;
  const locale=canonical.startsWith('Australia/')?'en-AU':canonical==='Europe/London'?'en-GB':'en-US';
  const zoneLabel=canonical==='Asia/Tokyo'?'JST':formatter(zone,{timeZoneName:'short'},locale).formatToParts(date).find(p=>p.type==='timeZoneName').value;
  const zoneName=formatter(zone,{timeZoneName:'long'},locale).formatToParts(date).find(p=>p.type==='timeZoneName').value;
  return {...parts,dateLabel,offset,zoneLabel,zoneName,delta:dayNumber(date,zone)-dayNumber(date,reference)};
}
