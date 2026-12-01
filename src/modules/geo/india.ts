// India's states and union territories: names, short codes, the first digits of their PIN codes, well-known cities,
// and a tile position for the hotspot map (one square per state, laid out roughly as on a real map).
export interface StateDef { code: string; name: string; col: number; row: number; alias?: string[] }
export const STATES: StateDef[] = [
  { code: 'JK', name: 'Jammu and Kashmir', col: 3, row: 0, alias: ['jammu & kashmir', 'j&k', 'jammu kashmir'] }, { code: 'LA', name: 'Ladakh', col: 4, row: 0 },
  { code: 'CH', name: 'Chandigarh', col: 1, row: 1 }, { code: 'PB', name: 'Punjab', col: 2, row: 1 }, { code: 'HP', name: 'Himachal Pradesh', col: 3, row: 1 }, { code: 'UK', name: 'Uttarakhand', col: 4, row: 1, alias: ['uttaranchal'] },
  { code: 'RJ', name: 'Rajasthan', col: 1, row: 2 }, { code: 'HR', name: 'Haryana', col: 2, row: 2 }, { code: 'DL', name: 'Delhi', col: 3, row: 2, alias: ['new delhi', 'nct of delhi', 'ncr'] }, { code: 'UP', name: 'Uttar Pradesh', col: 4, row: 2 }, { code: 'BR', name: 'Bihar', col: 5, row: 2 },
  { code: 'SK', name: 'Sikkim', col: 6, row: 2 }, { code: 'AS', name: 'Assam', col: 7, row: 2 }, { code: 'AR', name: 'Arunachal Pradesh', col: 8, row: 2 },
  { code: 'GJ', name: 'Gujarat', col: 0, row: 3 }, { code: 'DD', name: 'Dadra and Nagar Haveli and Daman and Diu', col: 1, row: 3, alias: ['daman and diu', 'daman', 'dadra and nagar haveli', 'dnh', 'diu'] }, { code: 'MP', name: 'Madhya Pradesh', col: 2, row: 3 }, { code: 'CG', name: 'Chhattisgarh', col: 3, row: 3, alias: ['chattisgarh', 'chhatisgarh'] },
  { code: 'JH', name: 'Jharkhand', col: 4, row: 3 }, { code: 'WB', name: 'West Bengal', col: 5, row: 3, alias: ['bengal'] }, { code: 'ML', name: 'Meghalaya', col: 6, row: 3 }, { code: 'NL', name: 'Nagaland', col: 7, row: 3 }, { code: 'MN', name: 'Manipur', col: 8, row: 3 },
  { code: 'MH', name: 'Maharashtra', col: 1, row: 4 }, { code: 'TS', name: 'Telangana', col: 2, row: 4, alias: ['tg'] }, { code: 'OD', name: 'Odisha', col: 3, row: 4, alias: ['orissa', 'or'] }, { code: 'TR', name: 'Tripura', col: 6, row: 4 }, { code: 'MZ', name: 'Mizoram', col: 7, row: 4 },
  { code: 'GA', name: 'Goa', col: 1, row: 5 }, { code: 'KA', name: 'Karnataka', col: 2, row: 5 }, { code: 'AP', name: 'Andhra Pradesh', col: 3, row: 5 },
  { code: 'KL', name: 'Kerala', col: 2, row: 6 }, { code: 'TN', name: 'Tamil Nadu', col: 3, row: 6, alias: ['tamilnadu'] }, { code: 'PY', name: 'Puducherry', col: 4, row: 6, alias: ['pondicherry'] },
  { code: 'LD', name: 'Lakshadweep', col: 0, row: 7 }, { code: 'AN', name: 'Andaman and Nicobar Islands', col: 5, row: 7, alias: ['andaman', 'andaman and nicobar', 'andaman & nicobar'] }
];
const BY_NAME = new Map<string, string>();
for (const s of STATES) { BY_NAME.set(s.name.toLowerCase(), s.name); BY_NAME.set(s.code.toLowerCase(), s.name); for (const a of s.alias || []) BY_NAME.set(a, s.name); }
/** The proper name of a state however it was typed ("orissa", "MH", "tamilnadu"), or '' when it is not a state. */
export function stateName(v: unknown): string { const k = String(v ?? '').toLowerCase().replace(/[.]/g, '').replace(/\s+/g, ' ').replace(/&/g, 'and').trim(); return BY_NAME.get(k) || BY_NAME.get(k.replace(/ and /g, ' & ')) || ''; }

// First three digits where a region differs from the rest of its two-digit block, then the two-digit blocks.
const PIN3: Record<string, string> = { '160': 'Chandigarh', '194': 'Ladakh', '246': 'Uttarakhand', '248': 'Uttarakhand', '249': 'Uttarakhand', '262': 'Uttarakhand', '263': 'Uttarakhand', '403': 'Goa', '605': 'Puducherry', '737': 'Sikkim', '744': 'Andaman and Nicobar Islands',
  '790': 'Arunachal Pradesh', '791': 'Arunachal Pradesh', '792': 'Arunachal Pradesh', '793': 'Meghalaya', '794': 'Meghalaya', '795': 'Manipur', '796': 'Mizoram', '797': 'Nagaland', '798': 'Nagaland', '799': 'Tripura',
  '814': 'Jharkhand', '815': 'Jharkhand', '816': 'Jharkhand', '822': 'Jharkhand', '825': 'Jharkhand', '826': 'Jharkhand', '827': 'Jharkhand', '828': 'Jharkhand', '829': 'Jharkhand', '831': 'Jharkhand', '832': 'Jharkhand', '833': 'Jharkhand', '834': 'Jharkhand', '835': 'Jharkhand' };
const PIN2: Record<string, string> = { '11': 'Delhi', '12': 'Haryana', '13': 'Haryana', '14': 'Punjab', '15': 'Punjab', '16': 'Punjab', '17': 'Himachal Pradesh', '18': 'Jammu and Kashmir', '19': 'Jammu and Kashmir',
  '20': 'Uttar Pradesh', '21': 'Uttar Pradesh', '22': 'Uttar Pradesh', '23': 'Uttar Pradesh', '24': 'Uttar Pradesh', '25': 'Uttar Pradesh', '26': 'Uttar Pradesh', '27': 'Uttar Pradesh', '28': 'Uttar Pradesh',
  '30': 'Rajasthan', '31': 'Rajasthan', '32': 'Rajasthan', '33': 'Rajasthan', '34': 'Rajasthan', '36': 'Gujarat', '37': 'Gujarat', '38': 'Gujarat', '39': 'Gujarat', '40': 'Maharashtra', '41': 'Maharashtra', '42': 'Maharashtra', '43': 'Maharashtra', '44': 'Maharashtra',
  '45': 'Madhya Pradesh', '46': 'Madhya Pradesh', '47': 'Madhya Pradesh', '48': 'Madhya Pradesh', '49': 'Chhattisgarh', '50': 'Telangana', '51': 'Andhra Pradesh', '52': 'Andhra Pradesh', '53': 'Andhra Pradesh',
  '56': 'Karnataka', '57': 'Karnataka', '58': 'Karnataka', '59': 'Karnataka', '60': 'Tamil Nadu', '61': 'Tamil Nadu', '62': 'Tamil Nadu', '63': 'Tamil Nadu', '64': 'Tamil Nadu', '67': 'Kerala', '68': 'Kerala', '69': 'Kerala',
  '70': 'West Bengal', '71': 'West Bengal', '72': 'West Bengal', '73': 'West Bengal', '74': 'West Bengal', '75': 'Odisha', '76': 'Odisha', '77': 'Odisha', '78': 'Assam', '80': 'Bihar', '81': 'Bihar', '82': 'Bihar', '83': 'Jharkhand', '84': 'Bihar', '85': 'Bihar' };
/** The state a six-digit PIN code belongs to, from its first digits. '' when the code is not a valid PIN. */
export function stateOfPin(pin: unknown): string { const p = String(pin ?? '').replace(/\D/g, ''); return p.length === 6 ? PIN3[p.slice(0, 3)] || PIN2[p.slice(0, 2)] || '' : ''; }

const CITIES: Record<string, string[]> = {
  'Maharashtra': ['Mumbai', 'Pune', 'Nagpur', 'Nashik', 'Thane', 'Aurangabad', 'Chhatrapati Sambhajinagar', 'Solapur', 'Kolhapur', 'Sangli', 'Satara', 'Jalgaon', 'Amravati', 'Akola', 'Latur', 'Ahmednagar', 'Navi Mumbai', 'Nanded', 'Dhule', 'Ratnagiri'],
  'Gujarat': ['Ahmedabad', 'Surat', 'Vadodara', 'Rajkot', 'Bhavnagar', 'Jamnagar', 'Gandhinagar', 'Junagadh', 'Anand', 'Bhuj', 'Navsari', 'Vapi', 'Mehsana', 'Morbi'],
  'Rajasthan': ['Jaipur', 'Jodhpur', 'Udaipur', 'Kota', 'Ajmer', 'Bikaner', 'Alwar', 'Sikar', 'Bhilwara'], 'Madhya Pradesh': ['Indore', 'Bhopal', 'Gwalior', 'Jabalpur', 'Ujjain', 'Sagar', 'Ratlam', 'Satna'],
  'Karnataka': ['Bengaluru', 'Bangalore', 'Mysuru', 'Mysore', 'Hubballi', 'Hubli', 'Mangaluru', 'Mangalore', 'Belagavi', 'Belgaum', 'Davanagere', 'Kalaburagi', 'Gulbarga', 'Shivamogga', 'Udupi', 'Ballari'],
  'Tamil Nadu': ['Chennai', 'Coimbatore', 'Madurai', 'Tiruchirappalli', 'Trichy', 'Salem', 'Tirunelveli', 'Erode', 'Tiruppur', 'Vellore', 'Thanjavur', 'Thoothukudi', 'Hosur', 'Nagercoil', 'Kanchipuram'],
  'Telangana': ['Hyderabad', 'Secunderabad', 'Warangal', 'Karimnagar', 'Nizamabad', 'Khammam'], 'Andhra Pradesh': ['Visakhapatnam', 'Vizag', 'Vijayawada', 'Guntur', 'Nellore', 'Tirupati', 'Kurnool', 'Rajahmundry', 'Kakinada', 'Anantapur'],
  'Kerala': ['Kochi', 'Cochin', 'Thiruvananthapuram', 'Trivandrum', 'Kozhikode', 'Calicut', 'Thrissur', 'Kollam', 'Kannur', 'Palakkad', 'Kottayam', 'Malappuram', 'Alappuzha'],
  'Delhi': ['Delhi', 'New Delhi'], 'Uttar Pradesh': ['Lucknow', 'Kanpur', 'Agra', 'Varanasi', 'Meerut', 'Prayagraj', 'Allahabad', 'Ghaziabad', 'Noida', 'Bareilly', 'Aligarh', 'Moradabad', 'Gorakhpur', 'Jhansi', 'Mathura', 'Saharanpur'],
  'Haryana': ['Gurugram', 'Gurgaon', 'Faridabad', 'Panipat', 'Ambala', 'Karnal', 'Rohtak', 'Hisar', 'Sonipat'], 'Punjab': ['Ludhiana', 'Amritsar', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali'], 'Chandigarh': ['Chandigarh'],
  'West Bengal': ['Kolkata', 'Calcutta', 'Howrah', 'Siliguri', 'Durgapur', 'Asansol'], 'Bihar': ['Patna', 'Gaya', 'Muzaffarpur', 'Bhagalpur', 'Darbhanga'], 'Jharkhand': ['Ranchi', 'Jamshedpur', 'Dhanbad', 'Bokaro'],
  'Odisha': ['Bhubaneswar', 'Cuttack', 'Rourkela', 'Berhampur', 'Sambalpur'], 'Chhattisgarh': ['Raipur', 'Bhilai', 'Bilaspur', 'Durg', 'Korba'], 'Assam': ['Guwahati', 'Dibrugarh', 'Silchar', 'Jorhat'],
  'Uttarakhand': ['Dehradun', 'Haridwar', 'Haldwani', 'Roorkee', 'Rishikesh'], 'Himachal Pradesh': ['Shimla', 'Mandi', 'Solan', 'Dharamshala'], 'Jammu and Kashmir': ['Srinagar', 'Jammu'], 'Goa': ['Panaji', 'Margao', 'Mapusa', 'Vasco'],
  'Puducherry': ['Puducherry', 'Pondicherry'], 'Tripura': ['Agartala'], 'Meghalaya': ['Shillong'], 'Manipur': ['Imphal'], 'Nagaland': ['Kohima', 'Dimapur'], 'Mizoram': ['Aizawl'], 'Sikkim': ['Gangtok'], 'Arunachal Pradesh': ['Itanagar'], 'Ladakh': ['Leh']
};
const CITY_STATE = new Map<string, string>(); for (const [s, list] of Object.entries(CITIES)) for (const c of list) CITY_STATE.set(c.toLowerCase(), s);
/** The state of a well-known city, or ''. */
export function stateOfCity(city: unknown): string { return CITY_STATE.get(String(city ?? '').toLowerCase().trim()) || ''; }

// The same drawing rule the state outlines were made with, so a position lands in the right place on the map.
const K = Math.cos((22 * Math.PI) / 180), SX = 600 / ((97.5 - 68) * K);
/** Where a latitude and longitude fall on the 600-wide map of India. */
export function onMap(lat: number, lng: number): { x: number; y: number } { return { x: Math.round((lng - 68) * K * SX * 10) / 10, y: Math.round((37.2 - lat) * SX * 10) / 10 }; }
