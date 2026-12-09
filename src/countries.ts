/**
 * Every country and territory with a dialing code (E.164).
 * `dial` has no plus sign; the number always goes out as E.164.
 * `example` is a sample national number, used as the input placeholder.
 */
export type Country = {
  /** ISO 3166-1 alpha-2 code. */
  iso: string;
  name: string;
  /** Dialing code without the plus sign, for example "44". */
  dial: string;
  flag: string;
  /** Example national number, shown as the placeholder. */
  example: string;
};

/** Build the flag emoji from the ISO code (regional indicator symbols). */
function flagOf(iso: string) {
  return iso
    .toUpperCase()
    .replace(/./g, ch => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}

type Row = [iso: string, name: string, dial: string, example: string];

const ROWS: Row[] = [
  ['AF', 'Afghanistan', '93', '701234567'],
  ['AL', 'Albania', '355', '672123456'],
  ['DZ', 'Algeria', '213', '551234567'],
  ['AS', 'American Samoa', '1684', '7331234'],
  ['AD', 'Andorra', '376', '312345'],
  ['AO', 'Angola', '244', '923123456'],
  ['AI', 'Anguilla', '1264', '2351234'],
  ['AG', 'Antigua and Barbuda', '1268', '4641234'],
  ['AR', 'Argentina', '54', '91123456789'],
  ['AM', 'Armenia', '374', '77123456'],
  ['AW', 'Aruba', '297', '5601234'],
  ['AU', 'Australia', '61', '412345678'],
  ['AT', 'Austria', '43', '664123456'],
  ['AZ', 'Azerbaijan', '994', '401234567'],
  ['BS', 'Bahamas', '1242', '3591234'],
  ['BH', 'Bahrain', '973', '36001234'],
  ['BD', 'Bangladesh', '880', '1812345678'],
  ['BB', 'Barbados', '1246', '2501234'],
  ['BY', 'Belarus', '375', '294911911'],
  ['BE', 'Belgium', '32', '470123456'],
  ['BZ', 'Belize', '501', '6221234'],
  ['BJ', 'Benin', '229', '90011234'],
  ['BM', 'Bermuda', '1441', '3701234'],
  ['BT', 'Bhutan', '975', '17123456'],
  ['BO', 'Bolivia', '591', '71234567'],
  ['BA', 'Bosnia and Herzegovina', '387', '61123456'],
  ['BW', 'Botswana', '267', '71123456'],
  ['BR', 'Brazil', '55', '11961234567'],
  ['IO', 'British Indian Ocean Territory', '246', '3801234'],
  ['VG', 'British Virgin Islands', '1284', '3001234'],
  ['BN', 'Brunei', '673', '7123456'],
  ['BG', 'Bulgaria', '359', '48123456'],
  ['BF', 'Burkina Faso', '226', '70123456'],
  ['BI', 'Burundi', '257', '79561234'],
  ['KH', 'Cambodia', '855', '91234567'],
  ['CM', 'Cameroon', '237', '671234567'],
  ['CA', 'Canada', '1', '5062345678'],
  ['CV', 'Cape Verde', '238', '9911234'],
  ['KY', 'Cayman Islands', '1345', '3456789'],
  ['CF', 'Central African Republic', '236', '70012345'],
  ['TD', 'Chad', '235', '63012345'],
  ['CL', 'Chile', '56', '221234567'],
  ['CN', 'China', '86', '13123456789'],
  ['CX', 'Christmas Island', '61', '412345678'],
  ['CC', 'Cocos Islands', '61', '412345678'],
  ['CO', 'Colombia', '57', '3211234567'],
  ['KM', 'Comoros', '269', '3212345'],
  ['CG', 'Congo', '242', '061234567'],
  ['CD', 'Congo (DRC)', '243', '991234567'],
  ['CK', 'Cook Islands', '682', '21234'],
  ['CR', 'Costa Rica', '506', '83123456'],
  ['CI', "Côte d'Ivoire", '225', '0123456789'],
  ['HR', 'Croatia', '385', '912345678'],
  ['CU', 'Cuba', '53', '51234567'],
  ['CW', 'Curaçao', '599', '95181234'],
  ['CY', 'Cyprus', '357', '96123456'],
  ['CZ', 'Czechia', '420', '601123456'],
  ['DK', 'Denmark', '45', '20123456'],
  ['DJ', 'Djibouti', '253', '77812345'],
  ['DM', 'Dominica', '1767', '2251234'],
  ['DO', 'Dominican Republic', '1809', '8092345678'],
  ['EC', 'Ecuador', '593', '991234567'],
  ['EG', 'Egypt', '20', '1001234567'],
  ['SV', 'El Salvador', '503', '70123456'],
  ['GQ', 'Equatorial Guinea', '240', '222123456'],
  ['ER', 'Eritrea', '291', '7123456'],
  ['EE', 'Estonia', '372', '51234567'],
  ['SZ', 'Eswatini', '268', '76123456'],
  ['ET', 'Ethiopia', '251', '911234567'],
  ['FK', 'Falkland Islands', '500', '51234'],
  ['FO', 'Faroe Islands', '298', '211234'],
  ['FJ', 'Fiji', '679', '7012345'],
  ['FI', 'Finland', '358', '412345678'],
  ['FR', 'France', '33', '612345678'],
  ['GF', 'French Guiana', '594', '694201234'],
  ['PF', 'French Polynesia', '689', '87123456'],
  ['GA', 'Gabon', '241', '06212345'],
  ['GM', 'Gambia', '220', '3012345'],
  ['GE', 'Georgia', '995', '555123456'],
  ['DE', 'Germany', '49', '15123456789'],
  ['GH', 'Ghana', '233', '231234567'],
  ['GI', 'Gibraltar', '350', '57123456'],
  ['GR', 'Greece', '30', '6912345678'],
  ['GL', 'Greenland', '299', '221234'],
  ['GD', 'Grenada', '1473', '4031234'],
  ['GP', 'Guadeloupe', '590', '690001234'],
  ['GU', 'Guam', '1671', '6711234567'],
  ['GT', 'Guatemala', '502', '51234567'],
  ['GG', 'Guernsey', '44', '7781123456'],
  ['GN', 'Guinea', '224', '621123456'],
  ['GW', 'Guinea-Bissau', '245', '955123456'],
  ['GY', 'Guyana', '592', '6091234'],
  ['HT', 'Haiti', '509', '34123456'],
  ['HN', 'Honduras', '504', '91234567'],
  ['HK', 'Hong Kong', '852', '51234567'],
  ['HU', 'Hungary', '36', '201234567'],
  ['IS', 'Iceland', '354', '6101234'],
  ['IN', 'India', '91', '8123456789'],
  ['ID', 'Indonesia', '62', '8123456789'],
  ['IR', 'Iran', '98', '9123456789'],
  ['IQ', 'Iraq', '964', '7912345678'],
  ['IE', 'Ireland', '353', '851234567'],
  ['IM', 'Isle of Man', '44', '7524123456'],
  ['IL', 'Israel', '972', '502123456'],
  ['IT', 'Italy', '39', '3123456789'],
  ['JM', 'Jamaica', '1876', '2101234'],
  ['JP', 'Japan', '81', '9012345678'],
  ['JE', 'Jersey', '44', '7797123456'],
  ['JO', 'Jordan', '962', '790123456'],
  ['KZ', 'Kazakhstan', '7', '7012345678'],
  ['KE', 'Kenya', '254', '712345678'],
  ['KI', 'Kiribati', '686', '72001234'],
  ['XK', 'Kosovo', '383', '44123456'],
  ['KW', 'Kuwait', '965', '50012345'],
  ['KG', 'Kyrgyzstan', '996', '700123456'],
  ['LA', 'Laos', '856', '2023123456'],
  ['LV', 'Latvia', '371', '20123456'],
  ['LB', 'Lebanon', '961', '71123456'],
  ['LS', 'Lesotho', '266', '50123456'],
  ['LR', 'Liberia', '231', '770123456'],
  ['LY', 'Libya', '218', '912345678'],
  ['LI', 'Liechtenstein', '423', '660234567'],
  ['LT', 'Lithuania', '370', '61234567'],
  ['LU', 'Luxembourg', '352', '628123456'],
  ['MO', 'Macao', '853', '66123456'],
  ['MG', 'Madagascar', '261', '321234567'],
  ['MW', 'Malawi', '265', '991234567'],
  ['MY', 'Malaysia', '60', '123456789'],
  ['MV', 'Maldives', '960', '7712345'],
  ['ML', 'Mali', '223', '65012345'],
  ['MT', 'Malta', '356', '96961234'],
  ['MH', 'Marshall Islands', '692', '2351234'],
  ['MQ', 'Martinique', '596', '696201234'],
  ['MR', 'Mauritania', '222', '22123456'],
  ['MU', 'Mauritius', '230', '52512345'],
  ['YT', 'Mayotte', '262', '639012345'],
  ['MX', 'Mexico', '52', '5512345678'],
  ['FM', 'Micronesia', '691', '3501234'],
  ['MD', 'Moldova', '373', '62112345'],
  ['MC', 'Monaco', '377', '612345678'],
  ['MN', 'Mongolia', '976', '88123456'],
  ['ME', 'Montenegro', '382', '67622901'],
  ['MS', 'Montserrat', '1664', '4921234'],
  ['MA', 'Morocco', '212', '650123456'],
  ['MZ', 'Mozambique', '258', '821234567'],
  ['MM', 'Myanmar', '95', '921234567'],
  ['NA', 'Namibia', '264', '811234567'],
  ['NR', 'Nauru', '674', '5551234'],
  ['NP', 'Nepal', '977', '9841234567'],
  ['NL', 'Netherlands', '31', '612345678'],
  ['NC', 'New Caledonia', '687', '751234'],
  ['NZ', 'New Zealand', '64', '211234567'],
  ['NI', 'Nicaragua', '505', '81234567'],
  ['NE', 'Niger', '227', '93123456'],
  ['NG', 'Nigeria', '234', '8021234567'],
  ['NU', 'Niue', '683', '1234'],
  ['NF', 'Norfolk Island', '672', '381234'],
  ['KP', 'North Korea', '850', '1921234567'],
  ['MK', 'North Macedonia', '389', '72345678'],
  ['MP', 'Northern Mariana Islands', '1670', '6701234567'],
  ['NO', 'Norway', '47', '40612345'],
  ['OM', 'Oman', '968', '92123456'],
  ['PK', 'Pakistan', '92', '3012345678'],
  ['PW', 'Palau', '680', '7701234'],
  ['PS', 'Palestine', '970', '599123456'],
  ['PA', 'Panama', '507', '61234567'],
  ['PG', 'Papua New Guinea', '675', '70123456'],
  ['PY', 'Paraguay', '595', '981234567'],
  ['PE', 'Peru', '51', '912345678'],
  ['PH', 'Philippines', '63', '9171234567'],
  ['PL', 'Poland', '48', '512345678'],
  ['PT', 'Portugal', '351', '912345678'],
  ['PR', 'Puerto Rico', '1787', '7872345678'],
  ['QA', 'Qatar', '974', '33123456'],
  ['RE', 'Réunion', '262', '692123456'],
  ['RO', 'Romania', '40', '712345678'],
  ['RU', 'Russia', '7', '9123456789'],
  ['RW', 'Rwanda', '250', '781234567'],
  ['BL', 'Saint Barthélemy', '590', '690001234'],
  ['SH', 'Saint Helena', '290', '51234'],
  ['KN', 'Saint Kitts and Nevis', '1869', '7651234'],
  ['LC', 'Saint Lucia', '1758', '7581234'],
  ['MF', 'Saint Martin', '590', '690001234'],
  ['PM', 'Saint Pierre and Miquelon', '508', '551234'],
  ['VC', 'Saint Vincent and the Grenadines', '1784', '7841234'],
  ['WS', 'Samoa', '685', '7212345'],
  ['SM', 'San Marino', '378', '66661212'],
  ['ST', 'São Tomé and Príncipe', '239', '9812345'],
  ['SA', 'Saudi Arabia', '966', '512345678'],
  ['SN', 'Senegal', '221', '701234567'],
  ['RS', 'Serbia', '381', '601234567'],
  ['SC', 'Seychelles', '248', '2512345'],
  ['SL', 'Sierra Leone', '232', '25123456'],
  ['SG', 'Singapore', '65', '81234567'],
  ['SX', 'Sint Maarten', '1721', '5551234'],
  ['SK', 'Slovakia', '421', '901123456'],
  ['SI', 'Slovenia', '386', '31234567'],
  ['SB', 'Solomon Islands', '677', '7421234'],
  ['SO', 'Somalia', '252', '612345678'],
  ['ZA', 'South Africa', '27', '711234567'],
  ['KR', 'South Korea', '82', '1012345678'],
  ['SS', 'South Sudan', '211', '977123456'],
  ['ES', 'Spain', '34', '612345678'],
  ['LK', 'Sri Lanka', '94', '712345678'],
  ['SD', 'Sudan', '249', '911234567'],
  ['SR', 'Suriname', '597', '7412345'],
  ['SJ', 'Svalbard and Jan Mayen', '47', '40612345'],
  ['SE', 'Sweden', '46', '701234567'],
  ['CH', 'Switzerland', '41', '781234567'],
  ['SY', 'Syria', '963', '944567890'],
  ['TW', 'Taiwan', '886', '912345678'],
  ['TJ', 'Tajikistan', '992', '917123456'],
  ['TZ', 'Tanzania', '255', '621234567'],
  ['TH', 'Thailand', '66', '812345678'],
  ['TL', 'Timor-Leste', '670', '77212345'],
  ['TG', 'Togo', '228', '90112345'],
  ['TK', 'Tokelau', '690', '1234'],
  ['TO', 'Tonga', '676', '7715123'],
  ['TT', 'Trinidad and Tobago', '1868', '2911234'],
  ['TN', 'Tunisia', '216', '20123456'],
  ['TR', 'Türkiye', '90', '5012345678'],
  ['TM', 'Turkmenistan', '993', '66123456'],
  ['TC', 'Turks and Caicos Islands', '1649', '2312345'],
  ['TV', 'Tuvalu', '688', '7012345'],
  ['UG', 'Uganda', '256', '772123456'],
  ['UA', 'Ukraine', '380', '501234567'],
  ['AE', 'United Arab Emirates', '971', '501234567'],
  ['GB', 'United Kingdom', '44', '7400123456'],
  ['US', 'United States', '1', '2015550123'],
  ['UY', 'Uruguay', '598', '94231234'],
  ['UZ', 'Uzbekistan', '998', '912345678'],
  ['VU', 'Vanuatu', '678', '5912345'],
  ['VA', 'Vatican City', '39', '3123456789'],
  ['VE', 'Venezuela', '58', '4121234567'],
  ['VN', 'Vietnam', '84', '912345678'],
  ['VI', 'U.S. Virgin Islands', '1340', '3401234'],
  ['WF', 'Wallis and Futuna', '681', '501234'],
  ['EH', 'Western Sahara', '212', '650123456'],
  ['YE', 'Yemen', '967', '712345678'],
  ['ZM', 'Zambia', '260', '955123456'],
  ['ZW', 'Zimbabwe', '263', '712345678'],
];

export const COUNTRIES: Country[] = ROWS
  .map(([iso, name, dial, example]) => ({ iso, name, dial, example, flag: flagOf(iso) }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** The fallback when the device region is unknown or has no entry. */
export const FALLBACK_COUNTRY: Country =
  COUNTRIES.find(c => c.iso === 'US') || (COUNTRIES[0] as Country);

/** Find a country by ISO code, for example "GB". */
export function countryByIso(iso?: string | null): Country | undefined {
  if (!iso) return undefined;
  const key = iso.trim().toUpperCase();
  return COUNTRIES.find(c => c.iso === key);
}

/** Find a country by dialing code, with or without a plus sign. */
export function countryByDial(dial: string): Country | undefined {
  const key = dial.replace(/[^\d]/g, '');
  return COUNTRIES.find(c => c.dial === key);
}

/** Filter by name, ISO code or dialing code. An empty query returns all. */
export function searchCountries(query: string): Country[] {
  const q = query.trim().toLowerCase();
  if (!q) return COUNTRIES;
  const digits = q.replace(/[^\d]/g, '');
  return COUNTRIES.filter(c => {
    if (c.name.toLowerCase().includes(q)) return true;
    if (c.iso.toLowerCase() === q) return true;
    if (digits && c.dial.startsWith(digits)) return true;
    return false;
  });
}
