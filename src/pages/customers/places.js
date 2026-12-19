// Where customers are, as [latitude, longitude]: cities first, then the middle of the country for a city we don't know.
// Add a city here when a new one turns up in the customer list.
const PK = {
  Karachi: [24.86, 67.01], Lahore: [31.55, 74.35], Islamabad: [33.68, 73.05], Rawalpindi: [33.6, 73.07], Faisalabad: [31.42, 73.08],
  Multan: [30.2, 71.47], Peshawar: [34.01, 71.58], Quetta: [30.18, 67.0], Sialkot: [32.49, 74.53], Gujranwala: [32.16, 74.19],
  Hyderabad: [25.4, 68.37], Sargodha: [32.08, 72.67], Bahawalpur: [29.4, 71.68], Sukkur: [27.7, 68.86], Abbottabad: [34.15, 73.21],
  Gujrat: [32.57, 74.08], Jhelum: [32.94, 73.73], Sahiwal: [30.67, 73.1], 'Rahim Yar Khan': [28.42, 70.3], Mardan: [34.2, 72.04],
  Larkana: [27.56, 68.21], Sheikhupura: [31.71, 73.98], Okara: [30.81, 73.45], 'Dera Ghazi Khan': [30.05, 70.63], 'Dera Ismail Khan': [31.83, 70.9],
  Mirpur: [33.15, 73.75], Muzaffarabad: [34.37, 73.47], Gilgit: [35.92, 74.31], Kasur: [31.12, 74.45], Chakwal: [32.93, 72.85],
  'Wah Cantt': [33.8, 72.75], 'Mandi Bahauddin': [32.58, 73.49], Daska: [32.32, 74.35], Gwadar: [25.12, 62.32], Nawabshah: [26.24, 68.4],
  Mingora: [34.78, 72.36], Murree: [33.9, 73.39], Attock: [33.77, 72.36], Khanewal: [30.3, 71.93], Vehari: [30.04, 72.35], Jhang: [31.27, 72.32],
  Chiniot: [31.72, 72.98], Hafizabad: [32.07, 73.69], Narowal: [32.1, 74.87], Mianwali: [32.58, 71.53], Kohat: [33.59, 71.44],
  'Toba Tek Singh': [30.97, 72.48], Muridke: [31.8, 74.26], Wazirabad: [32.44, 74.12], Nowshera: [34.02, 71.98], Bannu: [32.99, 70.6],
  Jamshoro: [25.43, 68.28], Taxila: [33.75, 72.8],
}
const ABROAD = {
  Dubai: [25.2, 55.27], 'Abu Dhabi': [24.45, 54.38], Sharjah: [25.35, 55.4], Ajman: [25.4, 55.45], Doha: [25.29, 51.53], Riyadh: [24.71, 46.68],
  Jeddah: [21.49, 39.19], Muscat: [23.59, 58.38], 'Kuwait City': [29.38, 47.98], London: [51.51, -0.12], Croydon: [51.37, -0.1],
  Manchester: [53.48, -2.24], Birmingham: [52.48, -1.9], Toronto: [43.65, -79.38], Mississauga: [43.59, -79.64], Edmonton: [53.55, -113.49],
  Calgary: [51.05, -114.07], Vancouver: [49.28, -123.12], 'New York': [40.71, -74.0], Houston: [29.76, -95.37], Dallas: [32.78, -96.8],
  Chicago: [41.88, -87.63], Texas: [31.0, -99.0], Sydney: [-33.87, 151.21], Melbourne: [-37.81, 144.96],
}
const COUNTRY = {
  Pakistan: [30.4, 69.3], 'United Arab Emirates': [24.3, 54.3], 'United Kingdom': [53.0, -1.5], 'United States': [39.8, -98.6],
  Canada: [53.0, -105.0], 'Saudi Arabia': [24.0, 45.0], Qatar: [25.3, 51.2], Oman: [21.5, 55.9], Kuwait: [29.3, 47.5], Australia: [-25.0, 133.0],
}
const CITY = { ...PK, ...ABROAD }

// [lat, lng] for a customer's city, or the country's middle; null when neither is known
export const placeOf = (city, country) => CITY[city] || COUNTRY[country] || null
export const HOME = [30.5, 70.0]   // the globe turns back to Pakistan
