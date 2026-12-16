// City search. The place list knows most cities by their current official name only.

/** State as shown → state as the place list spells it, where they differ. */
const STATE_IN_LIST = {
  'Andaman and Nicobar Islands': 'Andaman and Nicobar',
  Delhi: 'National Capital Territory of Delhi',
};

export const STATES = [
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh',
  'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal',
];

const OTHER_NAMES = {
  ahmednagar: 'Ahilyanagar',
  allahabad: 'Prayagraj',
  alleppey: 'Alappuzha',
  banaras: 'Varanasi',
  bangalore: 'Bengaluru',
  baroda: 'Vadodara',
  belgaum: 'Belagavi',
  bellary: 'Ballari',
  benares: 'Varanasi',
  bhatinda: 'Bathinda',
  bombay: 'Mumbai',
  calcutta: 'Kolkata',
  calicut: 'Kozhikode',
  cannanore: 'Kannur',
  'chhatrapati sambhajinagar': 'Aurangabad',
  cochin: 'Kochi',
  conjeevaram: 'Kanchipuram',
  cuddapah: 'Kadapa',
  davanagere: 'Davangere',
  gulbarga: 'Kalaburagi',
  gurgaon: 'Gurugram',
  hoshangabad: 'Narmadapuram',
  hubli: 'Hubballi',
  madras: 'Chennai',
  mangalore: 'Mangaluru',
  mughalsarai: 'Pandit Deen Dayal Upadhyaya Nagar',
  mysore: 'Mysuru',
  nasik: 'Nashik',
  osmanabad: 'Dharashiv',
  panaji: 'Panjim',
  pondicherry: 'Puducherry',
  quilon: 'Kollam',
  'sahibzada ajit singh nagar': 'Mohali',
  shimoga: 'Shivamogga',
  simla: 'Shimla',
  tanjore: 'Thanjavur',
  trichur: 'Thrissur',
  trichy: 'Tiruchirappalli',
  trivandrum: 'Thiruvananthapuram',
  tuticorin: 'Thoothukudi',
  vizag: 'Visakhapatnam',
};

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '');
const shownState = (name) => Object.keys(STATE_IN_LIST).find((s) => STATE_IN_LIST[s] === name) ?? name;

export async function findPlaces(weather, query, state = '') {
  const typed = query.trim().toLowerCase();
  if (typed.length < 2) return [];
  const otherName = Object.keys(OTHER_NAMES)
    .find((name) => name === typed || (typed.length >= 4 && name.startsWith(typed)));
  const names = otherName ? [OTHER_NAMES[otherName], typed] : [typed];
  const found = (await Promise.all(names.map((name) => weather.places(name)))).flat();

  const seen = new Set();
  const places = [];
  for (const p of found) {
    if (!p.feature_code?.startsWith('PPL') || !p.admin1 || seen.has(p.id)) continue;
    const inState = shownState(plain(p.admin1));
    if (state && inState !== state) continue;
    seen.add(p.id);
    places.push({
      name: plain(p.name),
      district: p.admin2 ? plain(p.admin2).replace(/ district$/i, '') : '',
      state: inState,
      lat: p.latitude,
      lon: p.longitude,
    });
  }
  return places.slice(0, 8);
}
