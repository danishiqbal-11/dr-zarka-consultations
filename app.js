import { supabase, isSupabaseConfigured } from './supabase-client.js';

const defaultProfile = {
  name: 'Dr. Zarka', specialty: 'General Physician', qualifications: 'MBBS',
  experience: '', fee: 800, email: '',
  bio: 'Dr. Zarka believes good healthcare begins with a real conversation. Every consultation is unrushed, practical, and focused on helping you feel heard and well.'
};
const baseSlotTimes = ['09:00 AM','10:30 AM','11:30 AM','02:00 PM','03:30 PM','04:30 PM','05:30 PM','07:00 PM'];
const savedRegular = JSON.parse(localStorage.getItem('doctorRegularSlots') || 'null');
const regularSlots = savedRegular || baseSlotTimes.map((time, i) => ({time, available: i !== 2 && i !== 5}));
let customSlots = JSON.parse(localStorage.getItem('doctorCustomSlots') || '[]').map(slot => ({...slot, id: slot.id || newId()}));
let doctorProfile = JSON.parse(localStorage.getItem('doctorProfile') || 'null');
if (isSupabaseConfigured) doctorProfile = null;
let currentUser = null;
let availabilityDirty = false;
const state = { weekOffset: 0, selectedDate: null, selectedTime: null, platform: 'Zoom' };

const dateStrip = document.querySelector('#dateStrip');
const slots = document.querySelector('#slots');
const summaryDate = document.querySelector('#summaryDate');
const summaryTime = document.querySelector('#summaryTime');
const continueButton = document.querySelector('#continueButton');
const toast = document.querySelector('#toast');

function newId() {
  return globalThis.crypto?.randomUUID?.() || `slot-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function localDateKey(date) {
  const year = date.getFullYear();
  return `${year}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

function startOfWeek(offset = 0) {
  const date = new Date();
  date.setHours(12,0,0,0);
  date.setDate(date.getDate() + offset * 7);
  return date;
}

function displayTime(time24) {
  const [hours, minutes] = time24.split(':').map(Number);
  return new Date(2000,0,1,hours,minutes).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',hour12:true}).toUpperCase();
}

function renderDates() {
  const start = startOfWeek(state.weekOffset);
  document.querySelector('#monthLabel').textContent = start.toLocaleDateString('en-IN', {month:'long', year:'numeric'});
  dateStrip.innerHTML = '';
  for (let i=0; i<7; i++) {
    const date = new Date(start); date.setDate(start.getDate()+i);
    const key = localDateKey(date);
    const button = document.createElement('button');
    button.className = 'date-button' + (state.selectedDate === key ? ' active' : '');
    button.innerHTML = `<span>${date.toLocaleDateString('en-IN',{weekday:'short'})}</span><strong>${date.getDate()}</strong>`;
    button.addEventListener('click',()=>{state.selectedDate=key;state.selectedTime=null;renderDates();renderSlots();updateSummary();});
    dateStrip.appendChild(button);
  }
}

function availableTimesFor(dateKey) {
  const regular = regularSlots.filter(slot => slot.available).map(slot => ({time:slot.time,duration:30}));
  const custom = customSlots.filter(slot => slot.date === dateKey).map(slot => ({time:displayTime(slot.time),duration:Number(slot.duration)}));
  return [...regular, ...custom].filter((slot,index,array)=>array.findIndex(item=>item.time===slot.time)===index);
}

function renderSlots() {
  slots.innerHTML = '';
  const available = availableTimesFor(state.selectedDate || localDateKey(new Date()));
  available.forEach(item => {
    const button = document.createElement('button');
    button.className = 'slot' + (state.selectedTime === item.time ? ' active' : '');
    button.textContent = item.duration === 30 ? item.time : `${item.time} · ${item.duration}m`;
    button.addEventListener('click',()=>{state.selectedTime=item.time;renderSlots();updateSummary();});
    slots.appendChild(button);
  });
  if (!available.length) slots.innerHTML = '<p class="empty-slots">No slots are available on this date.</p>';
}

function updateSummary() {
  if (state.selectedDate) {
    const date = new Date(`${state.selectedDate}T12:00:00`);
    summaryDate.textContent = date.toLocaleDateString('en-IN',{weekday:'short',day:'numeric',month:'short'});
  } else summaryDate.textContent='Select a date';
  summaryTime.textContent=state.selectedTime||'Select a time';
  continueButton.disabled=!(state.selectedDate&&state.selectedTime);
}

function showToast(message) {
  toast.textContent=message;toast.classList.add('show');clearTimeout(showToast.timer);
  showToast.timer=setTimeout(()=>toast.classList.remove('show'),2600);
}

function profileValues() { return doctorProfile || defaultProfile; }

function applyProfile() {
  const profile = profileValues();
  document.querySelectorAll('[data-doctor-name]').forEach(element => element.textContent = profile.name);
  document.querySelector('#dashboardDoctorName').textContent = profile.name;
  document.querySelector('#doctorCredentials').textContent = `${profile.specialty} · ${profile.qualifications}`;
  document.querySelector('#doctorBio').textContent = profile.bio;
  document.querySelector('#consultationFee').textContent = `₹${profile.fee}`;
  document.querySelector('#paymentButton').textContent = `Proceed to payment · ₹${profile.fee}`;
  document.querySelector('#doctorInitials').textContent = profile.name.replace(/^Dr\.?\s*/i,'').split(/\s+/).map(part=>part[0]).join('').slice(0,2).toUpperCase() || 'DZ';
  document.title = `${profile.name} | Online Consultation`;
}

function fillProfileForm() {
  const form = document.querySelector('#profileForm');
  const profile = profileValues();
  Object.entries(profile).forEach(([key,value])=>{if(form.elements[key]) form.elements[key].value=value;});
}

function openProfileEditor() {
  fillProfileForm();
  const emailInput = document.querySelector('#profileForm [name="email"]');
  if (isSupabaseConfigured && currentUser) {
    emailInput.value = currentUser.email || '';
    emailInput.readOnly = true;
  } else emailInput.readOnly = false;
  document.querySelector('#profileDialog').showModal();
}

function rowToProfile(row, email = '') {
  return {
    name: row.display_name,
    specialty: row.specialty,
    qualifications: row.qualifications,
    experience: row.experience_years,
    fee: row.consultation_fee_paise / 100,
    email,
    bio: row.bio
  };
}

function profileToRow(profile) {
  const slug = profile.name.toLowerCase().replace(/^dr\.?\s*/,'').replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'') || 'zarka';
  return {
    id: currentUser.id,
    display_name: profile.name,
    slug,
    specialty: profile.specialty,
    qualifications: profile.qualifications,
    experience_years: Number(profile.experience),
    bio: profile.bio,
    consultation_fee_paise: Math.round(Number(profile.fee) * 100),
    consultation_duration_minutes: 30,
    timezone: 'Asia/Kolkata',
    meeting_provider: 'google_meet',
    is_public: true
  };
}

async function loadDoctorProfile(user) {
  const { data, error } = await supabase.from('doctor_profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  doctorProfile = data ? rowToProfile(data, user.email) : null;
  if (doctorProfile) applyProfile();
  return doctorProfile;
}

async function loadPublicProfile() {
  if (!isSupabaseConfigured) return;
  const { data, error } = await supabase.from('doctor_profiles').select('*').eq('is_public', true).limit(1).maybeSingle();
  if (error) { console.error('Unable to load public doctor profile', error.message); return; }
  if (data) { doctorProfile = rowToProfile(data); applyProfile(); }
}

function setFormStatus(id, message, success = false) {
  const element = document.querySelector(id);
  element.textContent = message;
  element.classList.toggle('success', success);
}

function showDashboard() {
  renderManager();
  document.querySelector('#dashboardDialog').showModal();
}

function setAuthenticatedUi(authenticated) {
  document.querySelector('#doctorLogin').textContent = authenticated ? 'Open dashboard' : 'Doctor login';
}

function saveAvailability() {
  localStorage.setItem('doctorRegularSlots',JSON.stringify(regularSlots));
  localStorage.setItem('doctorCustomSlots',JSON.stringify(customSlots));
  availabilityDirty = false;
  const button = document.querySelector('#saveAvailabilityButton');
  const status = document.querySelector('#availabilitySaveStatus');
  button.disabled = true;
  status.textContent = 'All changes saved';
  status.classList.remove('unsaved');
  showToast('Availability saved');
}

function markAvailabilityDirty() {
  availabilityDirty = true;
  const button = document.querySelector('#saveAvailabilityButton');
  const status = document.querySelector('#availabilitySaveStatus');
  button.disabled = false;
  status.textContent = 'You have unsaved changes';
  status.classList.add('unsaved');
}

function renderManager() {
  const manager=document.querySelector('#manageSlots');manager.innerHTML='';
  regularSlots.forEach((item,index)=>{
    const wrapper=document.createElement('div');wrapper.className='regular-slot-item';
    const button=document.createElement('button');
    button.className='manage-slot'+(item.available?' available':'');
    button.type='button';
    button.textContent=`${item.available?'✓ ':''}${item.time}`;
    button.addEventListener('click',()=>{regularSlots[index].available=!regularSlots[index].available;markAvailabilityDirty();renderManager();renderSlots();showToast(`${item.time} marked ${regularSlots[index].available?'available':'unavailable'}`);});
    const remove=document.createElement('button');remove.className='delete-slot';remove.type='button';remove.textContent='×';remove.setAttribute('aria-label',`Delete ${item.time} slot`);remove.title='Delete slot';
    remove.addEventListener('click',()=>{regularSlots.splice(index,1);markAvailabilityDirty();renderManager();renderSlots();showToast(`${item.time} deleted`);});
    wrapper.append(button,remove);manager.appendChild(wrapper);
  });
  document.querySelector('#availableCount').textContent=regularSlots.filter(slot=>slot.available).length+customSlots.length;
  renderCustomSlots();
}

function renderCustomSlots() {
  const list = document.querySelector('#customSlotsList');list.innerHTML='';
  if (!customSlots.length) { list.innerHTML='<span class="empty-slots">No custom slots added yet.</span>'; return; }
  customSlots.sort((a,b)=>`${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)).forEach(slot=>{
    const item=document.createElement('div');item.className='custom-slot-item';
    const date=new Date(`${slot.date}T12:00:00`).toLocaleDateString('en-IN',{day:'numeric',month:'short'});
    item.innerHTML=`<span>${date} · ${displayTime(slot.time)} · ${slot.duration} min</span><button type="button" aria-label="Delete custom slot" title="Delete slot">×</button>`;
    item.querySelector('button').addEventListener('click',()=>{customSlots=customSlots.filter(item=>item.id!==slot.id);markAvailabilityDirty();renderManager();renderSlots();showToast('Custom slot deleted');});
    list.appendChild(item);
  });
}

document.querySelector('#prevWeek').addEventListener('click',()=>{state.weekOffset--;state.selectedDate=null;state.selectedTime=null;renderDates();renderSlots();updateSummary();});
document.querySelector('#nextWeek').addEventListener('click',()=>{state.weekOffset++;state.selectedDate=null;state.selectedTime=null;renderDates();renderSlots();updateSummary();});
document.querySelectorAll('.platform').forEach(button=>button.addEventListener('click',()=>{document.querySelectorAll('.platform').forEach(b=>b.classList.remove('active'));button.classList.add('active');state.platform=button.dataset.platform;}));
continueButton.addEventListener('click',()=>document.querySelector('#bookingDialog').showModal());
document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>button.closest('dialog')?.close()));

document.querySelector('#patientForm').addEventListener('submit',event=>{
  event.preventDefault();const data=new FormData(event.currentTarget);document.querySelector('#bookingDialog').close();
  document.querySelector('#successText').textContent=`${data.get('name')}, your ${state.selectedTime} consultation with ${profileValues().name} is booked. A payment request and confirmation have been sent to ${data.get('email')}.`;
  document.querySelector('#meetingPlatform').textContent=state.platform;document.querySelector('#successDialog').showModal();
});

document.querySelector('#copyLink').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('https://meet.careconnect.demo/dr-zarka');showToast('Meeting link copied');}catch{showToast('Meeting link: meet.careconnect.demo/dr-zarka');}});
document.querySelector('#doctorLogin').addEventListener('click',()=>{
  if (isSupabaseConfigured && currentUser) showDashboard();
  else document.querySelector('#loginDialog').showModal();
});

document.querySelector('#loginForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.currentTarget;
  const submit=form.querySelector('[type="submit"]');
  const values=Object.fromEntries(new FormData(form));
  if (!isSupabaseConfigured) {
    document.querySelector('#loginDialog').close();
    if (!doctorProfile) openProfileEditor(); else showDashboard();
    return;
  }
  submit.disabled=true;setFormStatus('#loginStatus','Signing in…');
  const { data, error }=await supabase.auth.signInWithPassword({email:values.email,password:values.password});
  submit.disabled=false;
  if(error){setFormStatus('#loginStatus',error.message);return;}
  currentUser=data.user;setAuthenticatedUi(true);setFormStatus('#loginStatus','');document.querySelector('#loginDialog').close();
  try { const profile=await loadDoctorProfile(currentUser); if(profile) showDashboard(); else openProfileEditor(); }
  catch(error){showToast(`Unable to load profile: ${error.message}`);}
});

document.querySelector('#forgotPassword').addEventListener('click',async()=>{
  const email=document.querySelector('#loginForm [name="email"]').value.trim();
  if(!isSupabaseConfigured){setFormStatus('#loginStatus','Connect Supabase to send password-reset emails.');return;}
  if(!email){setFormStatus('#loginStatus','Enter your email address first.');return;}
  setFormStatus('#loginStatus','Sending reset email…');
  const { error }=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.origin});
  setFormStatus('#loginStatus',error?error.message:'Password-reset email sent.',!error);
});

document.querySelector('#profileForm').addEventListener('submit',async event=>{
  event.preventDefault();const form=event.currentTarget;const submit=form.querySelector('[type="submit"]');
  const data=Object.fromEntries(new FormData(form));data.fee=Number(data.fee);data.experience=Number(data.experience);
  if(isSupabaseConfigured){
    if(!currentUser){showToast('Your session expired. Please sign in again.');return;}
    submit.disabled=true;
    const { error }=await supabase.from('doctor_profiles').upsert(profileToRow(data),{onConflict:'id'});
    submit.disabled=false;
    if(error){showToast(`Profile was not saved: ${error.message}`);return;}
  } else localStorage.setItem('doctorProfile',JSON.stringify(data));
  doctorProfile=data;applyProfile();document.querySelector('#profileDialog').close();showDashboard();showToast('Profile updated');
});
document.querySelector('#editProfile').addEventListener('click',()=>{document.querySelector('#dashboardDialog').close();openProfileEditor();});

document.querySelector('#doctorLogout').addEventListener('click',async()=>{
  if(isSupabaseConfigured) await supabase.auth.signOut();
  currentUser=null;setAuthenticatedUi(false);document.querySelector('#dashboardDialog').close();showToast('Signed out securely');
  if(isSupabaseConfigured) await loadPublicProfile();
});

document.querySelector('#resetPasswordForm').addEventListener('submit',async event=>{
  event.preventDefault();const values=Object.fromEntries(new FormData(event.currentTarget));
  if(values.password!==values.confirmation){setFormStatus('#resetPasswordStatus','Passwords do not match.');return;}
  const { error }=await supabase.auth.updateUser({password:values.password});
  if(error){setFormStatus('#resetPasswordStatus',error.message);return;}
  setFormStatus('#resetPasswordStatus','Password updated successfully.',true);
  setTimeout(()=>document.querySelector('#resetPasswordDialog').close(),800);
});

document.querySelector('#customSlotForm').addEventListener('submit',event=>{
  event.preventDefault();const data=Object.fromEntries(new FormData(event.currentTarget));
  if(customSlots.some(slot=>slot.date===data.date&&slot.time===data.time)){showToast('That time slot already exists');return;}
  customSlots.push({...data,id:newId()});markAvailabilityDirty();event.currentTarget.reset();document.querySelector('#customDate').min=localDateKey(new Date());renderManager();renderSlots();showToast('Custom slot added — save your changes');
});

document.querySelector('#saveAvailabilityButton').addEventListener('click',saveAvailability);

document.querySelector('#menuButton').addEventListener('click',event=>{const header=document.querySelector('.site-header');header.classList.toggle('open');event.currentTarget.setAttribute('aria-expanded',header.classList.contains('open'));});
document.querySelector('#customDate').min=localDateKey(new Date());

async function initializeAuthentication() {
  const note=document.querySelector('#authModeNote');
  if(!isSupabaseConfigured){
    note.textContent='Demo mode — use any valid email and 8+ character password';
    applyProfile();return;
  }
  note.textContent='Authentication secured by Supabase';
  const { data:{session} }=await supabase.auth.getSession();
  currentUser=session?.user||null;setAuthenticatedUi(Boolean(currentUser));
  try {
    if(currentUser) await loadDoctorProfile(currentUser);
    else await loadPublicProfile();
  } catch(error){showToast(`Connection error: ${error.message}`);}
  supabase.auth.onAuthStateChange(event=>{
    if(event==='PASSWORD_RECOVERY') document.querySelector('#resetPasswordDialog').showModal();
    if(event==='SIGNED_OUT'){currentUser=null;setAuthenticatedUi(false);}
  });
}

applyProfile();renderDates();renderSlots();updateSummary();initializeAuthentication();
