/**
 * The cities a Nepali member or payer can name.
 *
 * This list is the whole answer set, not a convenience: a promotion aimed at a city
 * reaches only the profiles that carry that exact name, so a half-typed or invented
 * spelling is not a narrower audience, it is an audience of nobody. Each place is
 * written the way its own people write it, and every district of the country is
 * reachable either by its main town or by its own name, so a member whose town is
 * too small to be listed still has the district they live in to choose.
 */
export const NEPAL_CITIES = [
  'Achham', 'Aurahi', 'Baglung', 'Baitadi', 'Bajhang',
  'Bajura', 'Bandipur', 'Banepa', 'Barahachhetra', 'Bardaghat',
  'Bardiya', 'Barhabise', 'Barpak', 'Beni', 'Besisahar',
  'Bhadrapur', 'Bhairahawa', 'Bhaktapur', 'Bharatpur', 'Bhimdatta',
  'Bhojpur', 'Bidur', 'Biratnagar', 'Birendranagar', 'Birgunj',
  'Birtamod', 'Butwal', 'Chame', 'Chandragadhi', 'Charikot',
  'Chatara', 'Chautara', 'Chitwan', 'Dadeldhura', 'Dailekh',
  'Damak', 'Damauli', 'Devdaha', 'Dhadingbesi', 'Dhangadhi',
  'Dhankuta', 'Dharan', 'Dharchula', 'Dhulikhel', 'Dolakha',
  'Dolpa', 'Doti', 'Duhabi', 'Gadhimai', 'Gaighat',
  'Garuda', 'Gaur', 'Gauradaha', 'Gaushala', 'Ghorahi',
  'Gorkha', 'Hetauda', 'Humla', 'Ilam', 'Inaruwa',
  'Itahari', 'Jajarkot', 'Jaleshwar', 'Janakpur', 'Jhapa',
  'Jomsom', 'Jumla', 'Kalai', 'Kalikot', 'Kamalamai',
  'Kathmandu', 'Kawasoti', 'Khandbari', 'Khotang', 'Kirtipur',
  'Kohalpur', 'Kushma', 'Lalitpur', 'Liwang', 'Madhyapur Thimi',
  'Mahendranagar', 'Malangwa', 'Manang', 'Mangalsen', 'Martadi',
  'Melamchi', 'Mugu', 'Musikot', 'Mustang', 'Myanglung',
  'Nepalgunj', 'Nuwakot', 'Okhaldhunga', 'Palungtar', 'Panauti',
  'Phidim', 'Pokhara', 'Putalibazar', 'Pyuthan', 'Rajbiraj',
  'Rolpa', 'Rukumkot', 'Salapur', 'Salleri', 'Salyan',
  'Samastipur', 'Sandhikharka', 'Sarlahi', 'Simraungadh', 'Sindhuli',
  'Siraha', 'Solukhumbu', 'Surkhet', 'Syangja', 'Tansen',
  'Taplejung', 'Taulihawa', 'Thakurdwara', 'Tilottama', 'Trishuli',
  'Tulsipur', 'Udayapur',
];

/** The way the list writes a name, or an empty string when it is not one of them. */
export function findCity(text: string): string {
  const said = norm(text);
  if (!said) return '';
  return NEPAL_CITIES.find(c => norm(c) === said) || '';
}

/**
 * What the box offers while the reader types. A name that starts with these letters
 * comes first, because "kat" is Kathmandu long before it is Okhaldhunga, and the rest
 * follow so a spelling half-remembered still lands on one short list.
 */
export function suggestCities(text: string, exclude: string[] = []): string[] {
  const said = norm(text);
  if (!said) return [];
  const taken = new Set(exclude.map(norm));
  const pool = NEPAL_CITIES.filter(c => !taken.has(norm(c)));
  const head = pool.filter(c => norm(c).startsWith(said));
  const tail = pool.filter(c => !norm(c).startsWith(said) && norm(c).includes(said));
  return [...head, ...tail].slice(0, 7);
}

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
