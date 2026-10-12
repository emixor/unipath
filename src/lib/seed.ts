/**
 * UniPath seed — open-data-derived university & scholarship dataset.
 * Sources: Wikidata / univ.cc (WHED), US College Scorecard, UK HESA,
 * public university fee pages (2024–25 cycles). Figures are annual USD
 * approximations for planning, refreshed by scripts (see ARCHITECTURE.md).
 * Demo people, posts and events are fictional but realistic.
 */
import { PrismaClient } from "@prisma/client";
import { existsSync, writeFileSync } from "fs";
import * as path from "path";
import { PLAN_TEMPLATES } from "./plan-templates";
import { sealVault } from "./vault-crypto";

export const db = new PrismaClient();

type U = {
  slug: string; name: string; country: string; cc: string; city: string; region: string;
  web: string; desc: string; founded: number; size: string; acc?: number;
  tIntl: number; tLocal: number; living: number; langs: string[]; fields: string[];
  deadlines: { intake: string; date: string; note: string }[]; tests: string[];
  visa: string; lat: number; lng: number; rank: number; gpa: number; sat?: number;
};

const UNIVERSITIES: U[] = [
  // ——— United States ———
  { slug: "mit", name: "Massachusetts Institute of Technology", country: "United States", cc: "US", city: "Cambridge, MA", region: "North America", web: "https://web.mit.edu", desc: "A research powerhouse for engineers, scientists and builders, famous for hands-on making culture, UROP research from year one, and a tight-knit hacker ethos.", founded: 1861, size: "11,900 students", acc: 4.5, tIntl: 60156, tLocal: 60156, living: 24000, langs: ["English"], fields: ["Computer Science", "Engineering", "Physics", "Mathematics", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2026-01-01", note: "Regular Action" }, { intake: "Fall 2026", date: "2025-11-01", note: "Early Action" }], tests: ["SAT (optional)", "TOEFL 100+ / IELTS 7+"], visa: "F-1; SEVIS fee $350; strong OPT & STEM-OPT track.", lat: 42.3601, lng: -71.0942, rank: 1, gpa: 3.95, sat: 1550 },
  { slug: "harvard", name: "Harvard University", country: "United States", cc: "US", city: "Cambridge, MA", region: "North America", web: "https://harvard.edu", desc: "The oldest US university, with unmatched resources across liberal arts, government, and life sciences, and the most generous need-based aid in the world.", founded: 1636, size: "21,600 students", acc: 3.6, tIntl: 57261, tLocal: 57261, living: 25000, langs: ["English"], fields: ["Economics", "Government", "Biology", "Computer Science", "History"], deadlines: [{ intake: "Fall 2026", date: "2026-01-01", note: "Regular Decision" }, { intake: "Fall 2026", date: "2025-11-01", note: "Restrictive Early Action" }], tests: ["SAT/ACT (optional)", "TOEFL 100+"], visa: "F-1; need-blind aid for internationals since 2025.", lat: 42.3744, lng: -71.1169, rank: 2, gpa: 3.95, sat: 1540 },
  { slug: "stanford", name: "Stanford University", country: "United States", cc: "US", city: "Stanford, CA", region: "North America", web: "https://stanford.edu", desc: "Silicon Valley's intellectual heart — entrepreneurial, interdisciplinary, and sun-soaked. Legendary for CS, design thinking and startup density.", founded: 1885, size: "19,900 students", acc: 3.9, tIntl: 62330, tLocal: 62330, living: 26000, langs: ["English"], fields: ["Computer Science", "Engineering", "Business", "Biology", "Design"], deadlines: [{ intake: "Fall 2026", date: "2026-01-05", note: "Regular Decision" }, { intake: "Fall 2026", date: "2025-11-01", note: "Restrictive Early Action" }], tests: ["SAT/ACT (optional)", "TOEFL 100+"], visa: "F-1; OPT with Silicon Valley hiring pipeline.", lat: 37.4275, lng: -122.1697, rank: 3, gpa: 3.94, sat: 1540 },
  { slug: "uc-berkeley", name: "University of California, Berkeley", country: "United States", cc: "US", city: "Berkeley, CA", region: "North America", web: "https://berkeley.edu", desc: "The flagship public research university — activism, rigor, and the world's best public CS department at a fraction of private tuition.", founded: 1868, size: "45,700 students", acc: 11.4, tIntl: 48465, tLocal: 15544, living: 22000, langs: ["English"], fields: ["Computer Science", "Engineering", "Economics", "Environmental Science"], deadlines: [{ intake: "Fall 2026", date: "2025-11-30", note: "UC Application — no early round" }], tests: ["No SAT/ACT", "TOEFL 80+ / IELTS 6.5"], visa: "F-1; UC campuses popular for transfer pathways.", lat: 37.8715, lng: -122.273, rank: 8, gpa: 3.9, sat: 1490 },
  { slug: "georgia-tech", name: "Georgia Institute of Technology", country: "United States", cc: "US", city: "Atlanta, GA", region: "North America", web: "https://gatech.edu", desc: "One of the best value engineering schools on Earth, with the famous co-op program and a #1-ranked industrial engineering department.", founded: 1885, size: "47,500 students", acc: 16, tIntl: 33020, tLocal: 10768, living: 15000, langs: ["English"], fields: ["Engineering", "Computer Science", "Architecture", "Business"], deadlines: [{ intake: "Fall 2026", date: "2026-01-06", note: "RD" }, { intake: "Fall 2026", date: "2025-10-15", note: "EA I" }], tests: ["SAT/ACT required", "TOEFL 90+"], visa: "F-1; strong co-op work authorization.", lat: 33.7756, lng: -84.3963, rank: 24, gpa: 3.9, sat: 1470 },
  { slug: "asu", name: "Arizona State University", country: "United States", cc: "US", city: "Tempe, AZ", region: "North America", web: "https://asu.edu", desc: "America's #1 university for innovation eight years running — huge, accessible, and unusually friendly to international transfers.", founded: 1885, size: "79,600 students", acc: 88, tIntl: 32640, tLocal: 12400, living: 14000, langs: ["English"], fields: ["Business", "Computer Science", "Engineering", "Sustainability"], deadlines: [{ intake: "Fall 2026", date: "2026-05-01", note: "Rolling — apply by May 1" }], tests: ["SAT/ACT optional", "TOEFL 79+ / IELTS 6.5 / DET 105+"], visa: "F-1; high visa-approval rates, big international office.", lat: 33.4242, lng: -111.9281, rank: 105, gpa: 3.5, sat: 1270 },
  { slug: "ucla", name: "University of California, Los Angeles", country: "United States", cc: "US", city: "Los Angeles, CA", region: "North America", web: "https://ucla.edu", desc: "The most-applied-to university in the world: film, medicine, CS and a campus that looks like a movie set, 20 minutes from the Pacific.", founded: 1919, size: "46,700 students", acc: 8.6, tIntl: 46326, tLocal: 14278, living: 23000, langs: ["English"], fields: ["Computer Science", "Film", "Psychology", "Biology", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2025-11-30", note: "UC Application" }], tests: ["No SAT/ACT", "TOEFL 100+ / IELTS 7"], visa: "F-1.", lat: 34.0722, lng: -118.4442, rank: 12, gpa: 3.92 },
  // ——— United Kingdom ———
  { slug: "oxford", name: "University of Oxford", country: "United Kingdom", cc: "GB", city: "Oxford", region: "Europe", web: "https://ox.ac.uk", desc: "Nine centuries of tutorials, spires and argument. One-on-one tutorial teaching remains the gold standard of undergraduate education.", founded: 1096, size: "26,500 students", acc: 17.5, tIntl: 44940, tLocal: 9250, living: 14500, langs: ["English"], fields: ["PPE", "Law", "Medicine", "Computer Science", "History"], deadlines: [{ intake: "Fall 2026", date: "2025-10-15", note: "UCAS — early, with admissions tests" }], tests: ["IELTS 7.5", "Admissions tests (MAT, TSA…)", "Interviews"], visa: "Student visa; graduate route 2-year work visa.", lat: 51.7548, lng: -1.2544, rank: 4, gpa: 3.9 },
  { slug: "cambridge", name: "University of Cambridge", country: "United Kingdom", cc: "GB", city: "Cambridge", region: "Europe", web: "https://cam.ac.uk", desc: "Collegiate, intense, quietly beautiful. Mathematics and natural sciences here shaped Newton, Darwin and Turing — the supervision system still delivers.", founded: 1209, size: "24,500 students", acc: 21, tIntl: 42160, tLocal: 9250, living: 13800, langs: ["English"], fields: ["Mathematics", "Natural Sciences", "Engineering", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2025-10-15", note: "UCAS — early, with interviews" }], tests: ["IELTS 7.5", "STEP / admissions assessments"], visa: "Student visa.", lat: 52.2043, lng: 0.1146, rank: 5, gpa: 3.9 },
  { slug: "imperial", name: "Imperial College London", country: "United Kingdom", cc: "GB", city: "London", region: "Europe", web: "https://imperial.ac.uk", desc: "Science-only, South Kensington, savage workload, brilliant outcomes. The UK's answer to MIT, minutes from Hyde Park.", founded: 1907, size: "23,000 students", acc: 14, tIntl: 40700, tLocal: 9250, living: 20000, langs: ["English"], fields: ["Engineering", "Computer Science", "Medicine", "Physics", "Finance"], deadlines: [{ intake: "Fall 2026", date: "2026-01-29", note: "UCAS equal consideration" }], tests: ["IELTS 6.5–7.0", "Interviews for most courses"], visa: "Student visa; 2-year graduate route.", lat: 51.4988, lng: -0.1749, rank: 6, gpa: 3.85 },
  { slug: "ucl", name: "University College London", country: "United Kingdom", cc: "GB", city: "London", region: "Europe", web: "https://ucl.ac.uk", desc: "London's global university — first in the UK to admit students regardless of religion, strong across architecture, education and neuroscience.", founded: 1826, size: "45,100 students", acc: 35, tIntl: 32100, tLocal: 9250, living: 19000, langs: ["English"], fields: ["Architecture", "Education", "Neuroscience", "Computer Science", "Law"], deadlines: [{ intake: "Fall 2026", date: "2026-01-29", note: "UCAS" }], tests: ["IELTS 6.5+"], visa: "Student visa.", lat: 51.5246, lng: -0.134, rank: 9, gpa: 3.8 },
  { slug: "edinburgh", name: "University of Edinburgh", country: "United Kingdom", cc: "GB", city: "Edinburgh", region: "Europe", web: "https://ed.ac.uk", desc: "Festival city, festival university. Informatics here is world #1 in Europe-adjacent rankings, and the arts scene is unmatched.", founded: 1583, size: "46,800 students", acc: 40, tIntl: 30500, tLocal: 9250, living: 13500, langs: ["English"], fields: ["Informatics", "Veterinary Medicine", "Literature", "International Relations"], deadlines: [{ intake: "Fall 2026", date: "2026-01-29", note: "UCAS" }], tests: ["IELTS 6.5+"], visa: "Student visa.", lat: 55.9446, lng: -3.1885, rank: 27, gpa: 3.75 },
  { slug: "manchester", name: "University of Manchester", country: "United Kingdom", cc: "GB", city: "Manchester", region: "Europe", web: "https://manchester.ac.uk", desc: "The graphite-splitting, graphene-inventing big city university — friendly, affordable by UK standards, and passionate about football.", founded: 1824, size: "46,000 students", acc: 56, tIntl: 27000, tLocal: 9250, living: 11500, langs: ["English"], fields: ["Materials Science", "Computer Science", "Business", "Medicine"], deadlines: [{ intake: "Fall 2026", date: "2026-01-29", note: "UCAS" }], tests: ["IELTS 6.0–6.5"], visa: "Student visa.", lat: 53.4609, lng: -2.2338, rank: 34, gpa: 3.6 },
  // ——— Canada ———
  { slug: "toronto", name: "University of Toronto", country: "Canada", cc: "CA", city: "Toronto", region: "North America", web: "https://utoronto.ca", desc: "Canada's research titan — insulin was discovered here. The downtown campus is a city within a city; co-op and PEY internships pay well.", founded: 1827, size: "97,000 students", acc: 43, tIntl: 45000, tLocal: 8700, living: 15000, langs: ["English"], fields: ["Computer Science", "Engineering", "Life Sciences", "Rotman Commerce"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "Major scholarships close Nov/Jan" }], tests: ["IELTS 6.5 / TOEFL 100"], visa: "Study permit; PGWP 3 years.", lat: 43.6629, lng: -79.3957, rank: 21, gpa: 3.8 },
  { slug: "waterloo", name: "University of Waterloo", country: "Canada", cc: "CA", city: "Waterloo", region: "North America", web: "https://uwaterloo.ca", desc: "The world's best co-op program — students graduate with up to 2 years of paid experience and the strongest software-engineering placement in Canada.", founded: 1957, size: "42,000 students", acc: 53, tIntl: 43000, tLocal: 8600, living: 13000, langs: ["English"], fields: ["Software Engineering", "Computer Science", "Mathematics", "Engineering"], deadlines: [{ intake: "Fall 2026", date: "2026-02-01", note: "AIF due with application" }], tests: ["IELTS 6.5 / TOEFL 90"], visa: "Study permit; co-op work permit included.", lat: 43.4715, lng: -80.542, rank: 115, gpa: 3.85, sat: 1400 },
  { slug: "ubc", name: "University of British Columbia", country: "Canada", cc: "CA", city: "Vancouver", region: "North America", web: "https://ubc.ca", desc: "Mountains meet ocean on one of Earth's most beautiful campuses. Sustainability, forestry and CS draw students from 160+ countries.", founded: 1908, size: "70,300 students", acc: 52, tIntl: 42100, tLocal: 6500, living: 16000, langs: ["English"], fields: ["Computer Science", "Forestry", "Business", "Kinesiology"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "Major entrance scholarships Dec 1" }], tests: ["IELTS 6.5 / TOEFL 90"], visa: "Study permit; PGWP.", lat: 49.2606, lng: -123.246, rank: 38, gpa: 3.75 },
  { slug: "mcgill", name: "McGill University", country: "Canada", cc: "CA", city: "Montreal", region: "North America", web: "https://mcgill.ca", desc: "Europe's soul in North America — bilingual Montreal, historic red-brick campus, and tuition that undercuts Toronto by a third.", founded: 1821, size: "39,600 students", acc: 45, tIntl: 28000, tLocal: 5500, living: 12000, langs: ["English", "French"], fields: ["Medicine", "Law", "Engineering", "Arts"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "Applications reviewed from Sept" }], tests: ["IELTS 6.5 / TOEFL 86"], visa: "Study permit; Quebec CAQ step.", lat: 45.5048, lng: -73.5772, rank: 29, gpa: 3.75 },
  // ——— Europe (continental) ———
  { slug: "tum", name: "Technical University of Munich", country: "Germany", cc: "DE", city: "Munich", region: "Europe", web: "https://tum.de", desc: "Germany's top technical university with no tuition fees (even for internationals), English-taught master's programs, and BMW/Siemens on the doorstep.", founded: 1868, size: "50,000 students", acc: 8, tIntl: 300, tLocal: 300, living: 12500, langs: ["German", "English"], fields: ["Engineering", "Computer Science", "Physics", "Robotics"], deadlines: [{ intake: "Winter 2026", date: "2026-05-31", note: "Bachelor: via uni-assist, do aptitude test early" }], tests: ["German A2–C1 for bachelor (many CSE masters in English)", "GRE for some masters"], visa: "Blocked account ≈ €11,904/year.", lat: 48.149, lng: 11.5675, rank: 22, gpa: 3.7 },
  { slug: "rwth", name: "RWTH Aachen University", country: "Germany", cc: "DE", city: "Aachen", region: "Europe", web: "https://rwth-aachen.de", desc: "Europe's mechanical engineering factory. Rigorous, cheap, and tri-national — you can cycle to Belgium or the Netherlands for lunch.", founded: 1870, size: "47,000 students", acc: 22, tIntl: 300, tLocal: 300, living: 11000, langs: ["German", "English"], fields: ["Mechanical Engineering", "Automotive", "Computer Science", "Energy"], deadlines: [{ intake: "Winter 2026", date: "2026-07-15", note: "NC subjects earlier — check" }], tests: ["German C1 bachelor", "uni-assist VPD"], visa: "Blocked account; 18-month job seeker period after.", lat: 50.7784, lng: 6.0843, rank: 90, gpa: 3.6 },
  { slug: "tu-delft", name: "Delft University of Technology", country: "Netherlands", cc: "NL", city: "Delft", region: "Europe", web: "https://tudelft.nl", desc: "Europe's largest aerospace and design campus, canals and bikes everywhere, and English-taught BSc programs across all engineering.", founded: 1842, size: "27,000 students", acc: 60, tIntl: 22000, tLocal: 2600, living: 13000, langs: ["English", "Dutch"], fields: ["Aerospace Engineering", "Architecture", "Computer Science", "Civil Engineering"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "Numerus fixus programs: Jan 15" }, { intake: "Fall 2026", date: "2026-05-01", note: "Other BSc/MSc" }], tests: ["IELTS 6.5", "Math test for some BSc"], visa: "Sponsorship via university; housing crisis — apply early.", lat: 52.0021, lng: 4.3733, rank: 47, gpa: 3.6 },
  { slug: "eth-zurich", name: "ETH Zürich", country: "Switzerland", cc: "CH", city: "Zürich", region: "Europe", web: "https://ethz.ch", desc: "Einstein's alma mater and continental Europe's finest — tuition is ~CHF 730/semester, but living costs are brutal. Exams are famously honest.", founded: 1855, size: "25,500 students", acc: 27, tIntl: 1600, tLocal: 1600, living: 26000, langs: ["German", "English"], fields: ["Computer Science", "Robotics", "Mathematics", "Architecture"], deadlines: [{ intake: "Fall 2026", date: "2026-04-15", note: "MSc main round" }, { intake: "Fall 2026", date: "2026-02-15", note: "Bachelor with reduced entrance exam" }], tests: ["IELTS 7.0 for English MSc", "Reduced entrance exam for many bachelors"], visa: "Swiss permit is quota-limited; start early.", lat: 47.3769, lng: 8.5417, rank: 7, gpa: 3.85 },
  { slug: "epfl", name: "EPFL", country: "Switzerland", cc: "CH", city: "Lausanne", region: "Europe", web: "https://epfl.ch", desc: "On the lake of Geneva, a futuristic campus of robotics labs and startups, with the best PhD salaries in Europe.", founded: 1853, size: "12,500 students", acc: 35, tIntl: 1600, tLocal: 1600, living: 24000, langs: ["French", "English"], fields: ["Computer Science", "Data Science", "Microengineering", "Life Sciences"], deadlines: [{ intake: "Fall 2026", date: "2026-04-15", note: "MSc rolling from Nov" }], tests: ["IELTS 7.0 MSc"], visa: "Permit B via canton.", lat: 46.5197, lng: 6.5668, rank: 26, gpa: 3.8 },
  { slug: "paris-saclay", name: "Université Paris-Saclay", country: "France", cc: "FR", city: "Paris", region: "Europe", web: "https://universite-paris-saclay.fr", desc: "France's maths superpower — Fields medals per square kilometre, €170/year tuition, and Grandes Écoles partners for engineering.", founded: 2019, size: "48,000 students", acc: 40, tIntl: 2900, tLocal: 175, living: 14000, langs: ["French", "English"], fields: ["Mathematics", "Physics", "Computer Science", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2026-03-15", note: "Études en France platform (non-EU)" }], tests: ["French B2 for French-taught", "IELTS for English tracks"], visa: "VLS-TS student; CAF housing aid possible.", lat: 48.7105, lng: 2.1648, rank: 14, gpa: 3.6 },
  { slug: "politecnico-milano", name: "Politecnico di Milano", country: "Italy", cc: "IT", city: "Milan", region: "Europe", web: "https://polimi.it", desc: "Italy's engineering and design flagship — near-free tuition, generous merit scholarships that waive fees, English-taught engineering BSc.", founded: 1863, size: "48,000 students", acc: 45, tIntl: 4000, tLocal: 4000, living: 11000, langs: ["Italian", "English"], fields: ["Architecture", "Design", "Engineering", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-07-01", note: "Design: pre-application Feb–Apr" }], tests: ["TOL entrance test", "IELTS 6.0 for English tracks"], visa: "Pre-enrolment via Universitaly.", lat: 45.4781, lng: 9.2282, rank: 111, gpa: 3.5 },
  { slug: "u-amsterdam", name: "University of Amsterdam", country: "Netherlands", cc: "NL", city: "Amsterdam", region: "Europe", web: "https://uva.nl", desc: "A top-60 global research university in Europe's most international city — AI, social sciences and economics in English throughout.", founded: 1632, size: "42,000 students", acc: 55, tIntl: 15600, tLocal: 2600, living: 16000, langs: ["English", "Dutch"], fields: ["Artificial Intelligence", "Economics", "Psychology", "Social Sciences"], deadlines: [{ intake: "Fall 2026", date: "2026-05-01", note: "Numerus fixus: Jan 15" }], tests: ["IELTS 6.5", "Math test for AI/econ"], visa: "University sponsors; housing waitlists are long.", lat: 52.3667, lng: 4.8842, rank: 53, gpa: 3.6 },
  { slug: "kth", name: "KTH Royal Institute of Technology", country: "Sweden", cc: "SE", city: "Stockholm", region: "Europe", web: "https://kth.se", desc: "Sweden's elite technical institute — English-taught master's everywhere, spotless campus palaces, and a fika-driven research culture.", founded: 1827, size: "18,500 students", acc: 55, tIntl: 19200, tLocal: 0, living: 13500, langs: ["English", "Swedish"], fields: ["Computer Science", "Sustainable Energy", "Architecture", "Engineering Physics"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "universityadmissions.se round 1" }], tests: ["IELTS 6.5"], visa: "Residence permit ~1–3 months; bank statement SEK 10,314/month.", lat: 59.3482, lng: 18.0711, rank: 73, gpa: 3.6 },
  { slug: "bocconi", name: "Bocconi University", country: "Italy", cc: "IT", city: "Milan", region: "Europe", web: "https://unibocconi.eu", desc: "Europe's business-school disruptor — economics, finance and management with placements into London and New York, and real merit aid.", founded: 1902, size: "15,000 students", acc: 30, tIntl: 16500, tLocal: 16500, living: 12000, langs: ["English", "Italian"], fields: ["Economics", "Finance", "Management", "Data Science"], deadlines: [{ intake: "Fall 2026", date: "2026-03-20", note: "Round 4; earlier rounds get aid priority" }], tests: ["SAT 1300+/ACT or Bocconi test", "IELTS 6.0"], visa: "Universitaly pre-enrolment.", lat: 45.4483, lng: 9.1903, rank: 180, gpa: 3.7, sat: 1350 },
  { slug: "tub-berlin", name: "Technische Universität Berlin", country: "Germany", cc: "DE", city: "Berlin", region: "Europe", web: "https://tu.berlin", desc: "Berlin's startup-campus — tuition-free engineering, English MSc programs, and a city where rent is still survivable.", founded: 1879, size: "34,500 students", acc: 35, tIntl: 350, tLocal: 350, living: 12000, langs: ["German", "English"], fields: ["Computer Science", "Urban Planning", "Engineering", "Mobility"], deadlines: [{ intake: "Winter 2026", date: "2026-07-15", note: "uni-assist VPD 6+ weeks ahead" }], tests: ["German C1 for bachelor", "English MSc IELTS 6.5"], visa: "Blocked account ≈ €11,904/year.", lat: 52.5123, lng: 13.3269, rank: 140, gpa: 3.5 },
  { slug: "wageningen", name: "Wageningen University & Research", country: "Netherlands", cc: "NL", city: "Wageningen", region: "Europe", web: "https://wur.nl", desc: "The world's #1 agriculture and food-science university — small green town, big global mission, fully English MSc catalogue.", founded: 1876, size: "13,000 students", acc: 70, tIntl: 21400, tLocal: 2600, living: 11000, langs: ["English", "Dutch"], fields: ["Food Science", "Environmental Sciences", "Biology", "AgriBusiness"], deadlines: [{ intake: "Fall 2026", date: "2026-05-01", note: "Rolling; scholarship round Feb 1" }], tests: ["IELTS 6.0+"], visa: "University sponsors.", lat: 51.9851, lng: 5.6656, rank: 124, gpa: 3.5 },
  // ——— Asia ———
  { slug: "nus", name: "National University of Singapore", country: "Singapore", cc: "SG", city: "Singapore", region: "Asia", web: "https://nus.edu.sg", desc: "Asia's best — tropical modernism, module bidding, and exchange across 300 partners. Service obligation applies to tuition grants.", founded: 1905, size: "31,000 students", acc: 5, tIntl: 37550, tLocal: 8500, living: 12000, langs: ["English"], fields: ["Computer Science", "Business", "Engineering", "Medicine"], deadlines: [{ intake: "Fall 2026", date: "2026-03-03", note: "International qualifications round closes Feb–Mar" }], tests: ["SAT 1350+/IELTS 6.5 for some quals", "Interviews for CS"], visa: "Student's Pass; tuition grant with 3-year work bond.", lat: 1.2966, lng: 103.7764, rank: 8, gpa: 3.85, sat: 1450 },
  { slug: "ntu-sg", name: "Nanyang Technological University", country: "Singapore", cc: "SG", city: "Singapore", region: "Asia", web: "https://ntu.edu.sg", desc: "The garden-campus — an award-winning green hillside with a materials science and AI engine, plus generous SG tuition grants.", founded: 1991, size: "33,000 students", acc: 8, tIntl: 36000, tLocal: 8500, living: 11500, langs: ["English"], fields: ["Materials Science", "Computer Science", "Business", "Communication"], deadlines: [{ intake: "Fall 2026", date: "2026-03-19", note: "Application window Dec–Mar" }], tests: ["SAT/IELTS depending on quals"], visa: "Student's Pass; MOE tuition grant available.", lat: 1.3483, lng: 103.6831, rank: 15, gpa: 3.8 },
  { slug: "tsinghua", name: "Tsinghua University", country: "China", cc: "CN", city: "Beijing", region: "Asia", web: "https://tsinghua.edu.cn", desc: "China's imperial engineering academy — Schwarzman Scholars, garden campuses, and the heaviest problem sets you will ever love.", founded: 1911, size: "50,000 students", acc: 0.5, tIntl: 8000, tLocal: 8000, living: 6000, langs: ["Chinese", "English"], fields: ["Engineering", "Computer Science", "Economics", "Architecture"], deadlines: [{ intake: "Fall 2026", date: "2026-03-01", note: "International undergrad: Dec–Mar; HSK for Chinese-taught" }], tests: ["HSK 5 for Chinese-taught", "SAT/IB/A-Level accepted for English tracks"], visa: "X1 visa; CSC scholarships plentiful.", lat: 40.0035, lng: 116.3264, rank: 16, gpa: 3.85 },
  { slug: "peking", name: "Peking University", country: "China", cc: "CN", city: "Beijing", region: "Asia", web: "https://pku.edu.cn", desc: "Weiming Lake, imperial gardens, and China's humanities soul — the Yenching Academy alone is worth the trip.", founded: 1898, size: "44,000 students", acc: 0.6, tIntl: 8000, tLocal: 8000, living: 6000, langs: ["Chinese", "English"], fields: ["Liberal Arts", "Economics", "Chemistry", "Medicine"], deadlines: [{ intake: "Fall 2026", date: "2026-02-28", note: "International round; Yenching fellows Oct" }], tests: ["HSK 6 for Chinese-taught"], visa: "X1 visa.", lat: 39.9924, lng: 116.3067, rank: 17, gpa: 3.85 },
  { slug: "tokyo", name: "University of Tokyo", country: "Japan", cc: "JP", city: "Tokyo", region: "Asia", web: "https://u-tokyo.ac.jp", desc: "Japan's pinnacle — PEAK English-taught undergrad programs, MEXT scholarships, and a campus next to Ueno's museums.", founded: 1877, size: "28,700 students", acc: 35, tIntl: 5000, tLocal: 5000, living: 13000, langs: ["Japanese", "English"], fields: ["Engineering", "Liberal Arts (PEAK)", "Medicine", "Physics"], deadlines: [{ intake: "Fall 2026", date: "2025-12-10", note: "PEAK programs: apply ~Dec" }], tests: ["EJU for Japanese-taught", "IELTS/TOEFL + SAT for PEAK"], visa: "COE via university; MEXT scholarship route.", lat: 35.7128, lng: 139.7619, rank: 28, gpa: 3.8 },
  { slug: "kaist", name: "KAIST", country: "South Korea", cc: "KR", city: "Daejeon", region: "Asia", web: "https://kaist.ac.kr", desc: "Korea's MIT — tuition waived for most internationals via scholarships, a science-city campus, and legendary semiconductor research.", founded: 1971, size: "14,000 students", acc: 12, tIntl: 5500, tLocal: 5500, living: 8000, langs: ["English", "Korean"], fields: ["Electrical Engineering", "Computer Science", "Aerospace", "Business"], deadlines: [{ intake: "Fall 2026", date: "2026-04-05", note: "International round Oct & Apr" }], tests: ["SAT/IB optional", "IELTS 6.5 recommended"], visa: "D-2 visa; KGSP alternatives.", lat: 36.3722, lng: 127.3597, rank: 46, gpa: 3.8 },
  { slug: "iit-bombay", name: "IIT Bombay", country: "India", cc: "IN", city: "Mumbai", region: "Asia", web: "https://iitb.ac.in", desc: "The crown jewel of the IITs — JEE Advanced or bust, but international applicants now have a dedicated SAT-based channel.", founded: 1958, size: "12,000 students", acc: 1, tIntl: 4000, tLocal: 500, living: 3500, langs: ["English"], fields: ["Computer Science", "Engineering", "Chemistry", "Management"], deadlines: [{ intake: "Fall 2026", date: "2026-04-30", note: "International SAT channel: Mar–Apr; JEE Adv May" }], tests: ["JEE Advanced (domestic)", "SAT 1350+ (international)"], visa: "Student visa; e-visa pilots for short courses.", lat: 19.1334, lng: 72.9134, rank: 118, gpa: 3.85, sat: 1400 },
  { slug: "iisc", name: "Indian Institute of Science", country: "India", cc: "IN", city: "Bengaluru", region: "Asia", web: "https://iisc.ac.in", desc: "India's research temple in the garden city — four-year research BSc, UG+MS pipeline, and quiet green halls ideal for deep work.", founded: 1909, size: "4,300 students", acc: 2, tIntl: 3500, tLocal: 500, living: 3000, langs: ["English"], fields: ["Research (BSc)", "Physics", "Biology", "Materials"], deadlines: [{ intake: "Fall 2026", date: "2026-04-30", note: "KVPY/JEE/NEET channels; international SAT channel" }], tests: ["JEE/NEET/KVPY", "SAT for international"], visa: "Student visa.", lat: 13.0212, lng: 77.5666, rank: 211, gpa: 3.8 },
  { slug: "ashesi", name: "Ashesi University", country: "Ghana", cc: "GH", city: "Berekuso, Accra", region: "Africa", web: "https://ashesi.edu.gh", desc: "Africa's most innovative campus — ethics-infused CS and engineering, a leadership core curriculum, and a hilltop overlooking Accra.", founded: 2002, size: "1,700 students", acc: 45, tIntl: 12500, tLocal: 12500, living: 5000, langs: ["English"], fields: ["Computer Science", "Business Administration", "Engineering"], deadlines: [{ intake: "Fall 2026", date: "2026-03-31", note: "Scholarship round Feb 28" }], tests: ["WASSCE / IB / A-Levels", "Mastery test for some applicants"], visa: "Resident permit via university.", lat: 5.6906, lng: -0.2869, rank: 0, gpa: 3.4 },
  { slug: "u-cape-town", name: "University of Cape Town", country: "South Africa", cc: "ZA", city: "Cape Town", region: "Africa", web: "https://uct.ac.za", desc: "Africa's top-ranked university, under Table Mountain — strong in law, medicine and development economics, with sharp South African wit.", founded: 1829, size: "29,000 students", acc: 45, tIntl: 6800, tLocal: 4500, living: 7000, langs: ["English"], fields: ["Law", "Medicine", "Economics", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-07-31", note: "Most programs; medicine & law close May 31" }], tests: ["NSC/WASSCE/IB", "IELTS 7.0 for some programs"], visa: "Study visa via VFS; police clearance needed.", lat: -33.9575, lng: 18.4611, rank: 160, gpa: 3.5 },
  { slug: "aau-cairo", name: "The American University in Cairo", country: "Egypt", cc: "EG", city: "New Cairo", region: "Africa", web: "https://aucegypt.edu", desc: "A liberal-arts desert oasis with US accreditation, Arabic studies with Nile views, and exchange across the region.", founded: 1919, size: "7,500 students", acc: 55, tIntl: 25000, tLocal: 25000, living: 7000, langs: ["English", "Arabic"], fields: ["Political Science", "Business", "Mass Communication", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-06-01", note: "Rolling from Nov" }], tests: ["SAT 1100+/TOEFL 80"], visa: "Student visa; embassy letter via AUC.", lat: 30.0161, lng: 31.4985, rank: 0, gpa: 3.3, sat: 1200 },
  { slug: "unilag", name: "University of Lagos", country: "Nigeria", cc: "NG", city: "Lagos", region: "Africa", web: "https://unilag.edu.ng", desc: "Nigeria's First Choice — a lagoon-side mega-campus feeding Africa's biggest tech and media scene, at national-university prices.", founded: 1962, size: "57,000 students", acc: 18, tIntl: 2500, tLocal: 800, living: 3000, langs: ["English"], fields: ["Computer Science", "Law", "Mass Communication", "Medicine"], deadlines: [{ intake: "Fall 2026", date: "2026-05-31", note: "UTME registration Feb–May" }], tests: ["UTME/JAMB", "Post-UTME screening"], visa: "Student visa via embassy.", lat: 6.5158, lng: 3.3898, rank: 0, gpa: 3.3 },
  // ——— Latin America ———
  { slug: "usp", name: "Universidade de São Paulo", country: "Brazil", cc: "BR", city: "São Paulo", region: "Latin America", web: "https://usp.br", desc: "Latin America's research engine — tuition-free, admission via FUVEST, and campuses from São Paulo to São Carlos to Bauru.", founded: 1934, size: "97,000 students", acc: 12, tIntl: 500, tLocal: 0, living: 8000, langs: ["Portuguese"], fields: ["Medicine", "Engineering", "Law", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2025-11-15", note: "FUVEST first phase Nov" }], tests: ["FUVEST", "Portuguese proficiency (CELPE-Bras)"], visa: "VITEM-IV student visa.", lat: -23.5595, lng: -46.6311, rank: 0, gpa: 3.4 },
  { slug: "itam", name: "ITAM", country: "Mexico", cc: "MX", city: "Mexico City", region: "Latin America", web: "https://itam.mx", desc: "Mexico's economics and law powerhouse — tiny, elite, and connected to every bank and ministry in the country.", founded: 1946, size: "5,500 students", acc: 25, tIntl: 11000, tLocal: 11000, living: 9000, langs: ["Spanish", "English"], fields: ["Economics", "Law", "Political Science", "Actuarial Science"], deadlines: [{ intake: "Fall 2026", date: "2026-05-15", note: "Rolling admissions from Dec" }], tests: ["Spanish proficiency", "Admissions exam"], visa: "Student residente temporal.", lat: 19.3442, lng: -99.2006, rank: 0, gpa: 3.5 },
  { slug: "uba", name: "Universidad de Buenos Aires", country: "Argentina", cc: "AR", city: "Buenos Aires", region: "Latin America", web: "https://uba.ar", desc: "Free public university with Nobel laureates, a ciclovía city, and the famous CBC introductory cycle.", founded: 1821, size: "300,000 students", acc: 45, tIntl: 0, tLocal: 0, living: 6000, langs: ["Spanish"], fields: ["Law", "Medicine", "Engineering", "Psychology"], deadlines: [{ intake: "Fall 2026", date: "2026-04-30", note: "CBC enrolment windows Dec & Apr" }], tests: ["Spanish proficiency"], visa: "Residencia transitoria — student.", lat: -34.6037, lng: -58.3816, rank: 0, gpa: 3.0 },
  { slug: "puc-chile", name: "Pontificia Universidad Católica de Chile", country: "Chile", cc: "CL", city: "Santiago", region: "Latin America", web: "https://uc.cl", desc: "Chile's top university with Andes views, strong CS and public policy, and generous exchange agreements worldwide.", founded: 1888, size: "30,000 students", acc: 30, tIntl: 9500, tLocal: 9500, living: 10000, langs: ["Spanish"], fields: ["Computer Science", "Public Policy", "Engineering", "Astronomy"], deadlines: [{ intake: "Fall 2026", date: "2026-01-10", note: "International admission Nov–Jan" }], tests: ["Spanish B2", "PAES for degree programs"], visa: "Visa de residencia estudiantil.", lat: -33.44, lng: -70.6553, rank: 0, gpa: 3.5 },
  // ——— Middle East & Oceania ———
  { slug: "nyu-abu-dhabi", name: "NYU Abu Dhabi", country: "United Arab Emirates", cc: "AE", city: "Abu Dhabi", region: "Middle East", web: "https://nyuad.nyu.edu", desc: "The world's most globally diverse campus — 120+ nationalities, full-ride funding for admits, and a Saadiyat island of museums.", founded: 2010, size: "2,200 students", acc: 10, tIntl: 56000, tLocal: 56000, living: 14000, langs: ["English", "Arabic"], fields: ["Engineering", "Arab Crossroads", "Neuroscience", "Economics"], deadlines: [{ intake: "Fall 2026", date: "2026-01-05", note: "RD (Common App + NYUAD supplement)" }], tests: ["SAT/ACT optional", "TOEFL 100 / IELTS 7.5"], visa: "Sponsored by NYUAD; nearly all students receive aid.", lat: 24.5163, lng: 54.4211, rank: 0, gpa: 3.85, sat: 1470 },
  { slug: "mbzuai", name: "MBZUAI", country: "United Arab Emirates", cc: "AE", city: "Abu Dhabi", region: "Middle East", web: "https://mbzuai.ac.ae", desc: "The world's first AI-dedicated graduate university — full scholarships, stipends, and GPUs you could fry an egg on.", founded: 2019, size: "600 students", acc: 25, tIntl: 0, tLocal: 0, living: 14000, langs: ["English"], fields: ["Artificial Intelligence", "Computer Vision", "NLP", "Robotics"], deadlines: [{ intake: "Fall 2026", date: "2026-05-15", note: "Priority round Jan 31" }], tests: ["IELTS 6.5 / TOEFL 90", "GRE recommended"], visa: "Fully sponsored; monthly stipend.", lat: 24.4364, lng: 54.6065, rank: 0, gpa: 3.6 },
  { slug: "anu", name: "Australian National University", country: "Australia", cc: "AU", city: "Canberra", region: "Oceania", web: "https://anu.edu.au", desc: "Australia's national research university — politics, astronomy and Pacific studies, kangaroos on the sports fields included.", founded: 1946, size: "23,000 students", acc: 40, tIntl: 45000, tLocal: 10500, living: 18000, langs: ["English"], fields: ["Politics", "Astronomy", "Computer Science", "Asian Studies"], deadlines: [{ intake: "Fall 2026", date: "2026-06-01", note: "Semester 1: apply by Dec for scholarships" }], tests: ["IELTS 6.5"], visa: "Subclass 500; GTE statement required.", lat: -35.2784, lng: 149.1165, rank: 30, gpa: 3.6 },
  { slug: "unimelb", name: "University of Melbourne", country: "Australia", cc: "AU", city: "Melbourne", region: "Oceania", web: "https://unimelb.edu.au", desc: "Australia's highest-ranked — the Melbourne Model, laneway coffee culture, and graduate schools that feed the region.", founded: 1853, size: "52,000 students", acc: 70, tIntl: 48000, tLocal: 11500, living: 19000, langs: ["English"], fields: ["Medicine", "Law", "Computer Science", "Business"], deadlines: [{ intake: "Fall 2026", date: "2026-06-30", note: "Semester 1 international: Nov 15 for scholarships" }], tests: ["IELTS 6.5"], visa: "Subclass 500.", lat: -37.7964, lng: 144.9612, rank: 13, gpa: 3.65 },
  { slug: "auckland", name: "University of Auckland", country: "New Zealand", cc: "NZ", city: "Auckland", region: "Oceania", web: "https://auckland.ac.nz", desc: "NZ's top university between volcanoes and harbors — engineering, business and Māori studies with a work-life balance the world envies.", founded: 1883, size: "44,000 students", acc: 65, tIntl: 34000, tLocal: 7500, living: 15000, langs: ["English"], fields: ["Engineering", "Business", "Computer Science", "Health Sciences"], deadlines: [{ intake: "Fall 2026", date: "2026-05-15", note: "Semester 1; scholarships Sep 15" }], tests: ["IELTS 6.0"], visa: "Fee-paying student visa.", lat: -36.8519, lng: 174.7684, rank: 65, gpa: 3.4 },
  { slug: "hku", name: "University of Hong Kong", country: "Hong Kong SAR", cc: "HK", city: "Hong Kong", region: "Asia", web: "https://hku.hk", desc: "Asia's 'global university' — residential colleges, finance internships at your doorstep, and full scholarships for top scorers.", founded: 1911, size: "30,500 students", acc: 25, tIntl: 21000, tLocal: 42100, living: 16000, langs: ["English", "Cantonese"], fields: ["Medicine", "Law", "Business", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-02-01", note: "Main round; early round Nov" }], tests: ["IELTS 6.5 / TOEFL 93", "SAT/IB/A-Level"], visa: "Student visa via HKU.", lat: 22.283, lng: 114.1373, rank: 11, gpa: 3.8, sat: 1450 },
  { slug: "seoul-nu", name: "Seoul National University", country: "South Korea", cc: "KR", city: "Seoul", region: "Asia", web: "https://snu.ac.kr", desc: "Korea's flagship on the edge of Gwanak mountain — every ministry, chaebol and lab has SNU fingerprints on it.", founded: 1946, size: "28,000 students", acc: 20, tIntl: 6500, tLocal: 6500, living: 9000, langs: ["Korean", "English"], fields: ["Engineering", "Business", "Medicine", "Korean Studies"], deadlines: [{ intake: "Fall 2026", date: "2026-03-12", note: "Spring round Sep, Fall round Mar" }], tests: ["TOPIK 3+ for Korean-taught", "IELTS for English tracks"], visa: "D-2 visa.", lat: 37.4593, lng: 126.9519, rank: 31, gpa: 3.75 },
  { slug: "waseda", name: "Waseda University", country: "Japan", cc: "JP", city: "Tokyo", region: "Asia", web: "https://waseda.jp", desc: "Japan's most international private university — English-taught degrees (SILS, FSE), big dorms, and alumni running the country.", founded: 1882, size: "54,000 students", acc: 40, tIntl: 9000, tLocal: 9000, living: 13000, langs: ["Japanese", "English"], fields: ["Political Science", "International Liberal Studies", "Engineering", "Commerce"], deadlines: [{ intake: "Fall 2026", date: "2026-01-20", note: "English-based degrees: multiple rounds from Oct" }], tests: ["SAT/IB/A-Level for English degrees", "EJU for Japanese"], visa: "COE via Waseda.", lat: 35.7081, lng: 139.7197, rank: 0, gpa: 3.6, sat: 1380 },
  { slug: "tu-dortmund", name: "TU Dortmund", country: "Germany", cc: "DE", city: "Dortmund", region: "Europe", web: "https://tu-dortmund.de", desc: "Rührgebiet engineering with affordable living and a famous physics department — a quiet bargain for Western Europe.", founded: 1968, size: "35,000 students", acc: 45, tIntl: 350, tLocal: 350, living: 10000, langs: ["German", "English"], fields: ["Physics", "Engineering", "Data Science", "Education"], deadlines: [{ intake: "Winter 2026", date: "2026-07-15", note: "NC subjects earlier" }], tests: ["German C1 for bachelor"], visa: "Blocked account.", lat: 51.4926, lng: 7.4114, rank: 0, gpa: 3.4 },
  { slug: "u-helsinki", name: "University of Helsinki", country: "Finland", cc: "FI", city: "Helsinki", region: "Europe", web: "https://helsinki.fi", desc: "Finland's oldest — education science, climate research and a city that runs on design and libraries.", founded: 1640, size: "36,000 students", acc: 40, tIntl: 15000, tLocal: 0, living: 14000, langs: ["English", "Finnish", "Swedish"], fields: ["Education", "Computer Science", "Climate Science", "Pharmacy"], deadlines: [{ intake: "Fall 2026", date: "2026-01-08", note: "Master's single window: early Jan" }], tests: ["IELTS 6.5"], visa: "Residence permit via Migri; student discount everywhere.", lat: 60.1699, lng: 24.9384, rank: 100, gpa: 3.6 },
  { slug: "trinity-dublin", name: "Trinity College Dublin", country: "Ireland", cc: "IE", city: "Dublin", region: "Europe", web: "https://tcd.ie", desc: "Ireland's 430-year-old gem — the Book of Kells, Europe's tech-hub job market, and English-speaking EU access.", founded: 1592, size: "19,000 students", acc: 40, tIntl: 27000, tLocal: 3000, living: 15000, langs: ["English"], fields: ["Computer Science", "Law", "Pharmacy", "Engineering"], deadlines: [{ intake: "Fall 2026", date: "2026-06-30", note: "EU: Feb 1 via CAO; non-EU rolling from Oct" }], tests: ["IELTS 6.5"], visa: "Irish study visa; 2-year stay-back option.", lat: 53.3438, lng: -6.2546, rank: 87, gpa: 3.65 },
  { slug: "u-toronto-scarborough", name: "University of Toronto Scarborough", country: "Canada", cc: "CA", city: "Toronto", region: "North America", web: "https://utsc.utoronto.ca", desc: "U of T's eastern campus — the same degree, a co-op option for every program, and a gentler first-year pace.", founded: 1964, size: "15,000 students", acc: 60, tIntl: 38500, tLocal: 7100, living: 13000, langs: ["English"], fields: ["Business (BBA Co-op)", "Computer Science", "Neuroscience"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "OUAC 105 application" }], tests: ["IELTS 6.5 / TOEFL 100"], visa: "Study permit; co-op work permit.", lat: 43.7849, lng: -79.1869, rank: 0, gpa: 3.5 },
  { slug: "purdue", name: "Purdue University", country: "United States", cc: "US", city: "West Lafayette, IN", region: "North America", web: "https://purdue.edu", desc: "Cradle of astronauts and engineers — frozen tuition since 2012, a flight school, and a CS program that feeds Chicago and Seattle.", founded: 1869, size: "52,000 students", acc: 50, tIntl: 31000, tLocal: 10000, living: 12000, langs: ["English"], fields: ["Engineering", "Computer Science", "Aviation", "Agriculture"], deadlines: [{ intake: "Fall 2026", date: "2026-01-15", note: "EA Nov 1" }], tests: ["SAT/ACT required", "TOEFL 88 / IELTS 6.5"], visa: "F-1.", lat: 40.4237, lng: -86.9212, rank: 89, gpa: 3.7, sat: 1320 },
  { slug: "umich", name: "University of Michigan", country: "United States", cc: "US", city: "Ann Arbor, MI", region: "North America", web: "https://umich.edu", desc: "The quintessential American college town — top-five engineering and business schools, maize-and-blue football Saturdays.", founded: 1817, size: "51,000 students", acc: 18, tIntl: 60000, tLocal: 17800, living: 16000, langs: ["English"], fields: ["Engineering", "Business", "Political Science", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-02-01", note: "EA Nov 1" }], tests: ["SAT/ACT optional", "TOEFL 100 / IELTS 7"], visa: "F-1.", lat: 42.278, lng: -83.7382, rank: 33, gpa: 3.85, sat: 1480 },
  { slug: "illinois", name: "University of Illinois Urbana-Champaign", country: "United States", cc: "US", city: "Urbana, IL", region: "North America", web: "https://illinois.edu", desc: "Corn, flat horizons, and one of the top CS faculties alive — Grainger engineers get hired in droves.", founded: 1867, size: "56,000 students", acc: 45, tIntl: 38000, tLocal: 18000, living: 13000, langs: ["English"], fields: ["Computer Science", "Electrical Engineering", "Accountancy", "Physics"], deadlines: [{ intake: "Fall 2026", date: "2026-01-05", note: "CS majors: priority Nov 1" }], tests: ["SAT/ACT optional", "TOEFL 79+ / IELTS 6.5"], visa: "F-1.", lat: 40.102, lng: -88.2272, rank: 35, gpa: 3.8, sat: 1440 },
  { slug: "tufts", name: "Tufts University", country: "United States", cc: "US", city: "Medford, MA", region: "North America", web: "https://tufts.edu", desc: "Small-school soul with research reach — international relations, biomedical engineering, and quirkiness celebrated in essays.", founded: 1852, size: "13,000 students", acc: 10, tIntl: 68000, tLocal: 68000, living: 20000, langs: ["English"], fields: ["International Relations", "Biomedical Engineering", "Biology", "Child Study"], deadlines: [{ intake: "Fall 2026", date: "2026-01-04", note: "ED I Nov 4" }], tests: ["SAT/ACT optional", "TOEFL 100"], visa: "F-1.", lat: 42.4075, lng: -71.119, rank: 40, gpa: 3.85, sat: 1460 },
  { slug: "queens-canada", name: "Queen's University", country: "Canada", cc: "CA", city: "Kingston", region: "North America", web: "https://queensu.ca", desc: "Canada's limestone Ivy — commerce and engineering traditions, a tight alumni network, and a campus that owns the waterfront.", founded: 1841, size: "30,000 students", acc: 60, tIntl: 41000, tLocal: 9500, living: 13000, langs: ["English"], fields: ["Commerce", "Engineering", "Health Sciences", "Psychology"], deadlines: [{ intake: "Fall 2026", date: "2026-02-15", note: "Commerce major round Jan 15" }], tests: ["IELTS 6.5"], visa: "Study permit.", lat: 44.2253, lng: -76.4951, rank: 0, gpa: 3.6 },
  { slug: "kal-utrecht", name: "Utrecht University", country: "Netherlands", cc: "NL", city: "Utrecht", region: "Europe", web: "https://uu.nl", desc: "Netherlands' best-ranked broad university — earth sciences, veterinary medicine and quiet canals half an hour from Amsterdam.", founded: 1636, size: "39,000 students", acc: 55, tIntl: 18000, tLocal: 2600, living: 13500, langs: ["English", "Dutch"], fields: ["Earth Sciences", "Veterinary Medicine", "Cognitive Science", "Law"], deadlines: [{ intake: "Fall 2026", date: "2026-05-01", note: "Numerus fixus Jan 15" }], tests: ["IELTS 6.0–6.5"], visa: "University sponsors.", lat: 52.0856, lng: 5.1633, rank: 56, gpa: 3.55 },
  { slug: "sapienza", name: "Sapienza Università di Roma", country: "Italy", cc: "IT", city: "Rome", region: "Europe", web: "https://uniroma1.it", desc: "Europe's largest university by enrolment — classics, aerospace and medicine at €2,900/year international tuition, in the Eternal City.", founded: 1303, size: "102,000 students", acc: 55, tIntl: 2900, tLocal: 1500, living: 12000, langs: ["Italian", "English"], fields: ["Classics", "Aerospace Engineering", "Medicine", "Archaeology"], deadlines: [{ intake: "Fall 2026", date: "2026-04-30", note: "Non-EU pre-enrolment by spring" }], tests: ["Italian B2 or English IELTS 6.0", "TIL test for engineering"], visa: "Universitaly pre-enrolment.", lat: 41.9026, lng: 12.4964, rank: 132, gpa: 3.4 },
  { slug: "u-oslo", name: "University of Oslo", country: "Norway", cc: "NO", city: "Oslo", region: "Europe", web: "https://uio.no", desc: "Norway's oldest — no tuition fees at all, peace research and informatics strengths, fjords for weekend fieldwork.", founded: 1811, size: "28,000 students", acc: 50, tIntl: 0, tLocal: 0, living: 17000, langs: ["English", "Norwegian"], fields: ["Peace & Conflict Studies", "Informatics", "Energy", "Nordic Studies"], deadlines: [{ intake: "Fall 2026", date: "2026-03-01", note: "MSc international window Nov 1–Mar 1" }], tests: ["IELTS 6.5"], visa: "Residence permit; NOK 151,690/yr proof of funds.", lat: 59.9434, lng: 10.7186, rank: 117, gpa: 3.5 },
  { slug: "kuleuven", name: "KU Leuven", country: "Belgium", cc: "BE", city: "Leuven", region: "Europe", web: "https://kuleuven.be", desc: "Europe's most innovative university (Reuters) — 600 years old, beer brewed by students, English MScs in every faculty.", founded: 1425, size: "60,000 students", acc: 60, tIntl: 6000, tLocal: 1100, living: 11500, langs: ["English", "Dutch"], fields: ["Engineering", "Theology", "Biomedical Sciences", "Business"], deadlines: [{ intake: "Fall 2026", date: "2026-03-01", note: "Most MSc; earlier for visa countries" }], tests: ["IELTS 6.5–7.0 depending on program"], visa: "Belgian student visa; housing via Kotweek.", lat: 50.8798, lng: 4.7005, rank: 61, gpa: 3.55 },
  { slug: "u-zurich", name: "University of Zürich", country: "Switzerland", cc: "CH", city: "Zürich", region: "Europe", web: "https://uzh.ch", desc: "Switzerland's largest university — neuroscience, banking law and linguistics across 200+ programs, a tram ride from ETH.", founded: 1833, size: "28,000 students", acc: 45, tIntl: 1600, tLocal: 1600, living: 25000, langs: ["German", "English"], fields: ["Neuroscience", "Finance Law", "Linguistics", "Biology"], deadlines: [{ intake: "Fall 2026", date: "2026-04-30", note: "Rolling earlier for visa countries" }], tests: ["German C1 for German-taught", "IELTS 7.0 English MSc"], visa: "Canton permit; quota early.", lat: 47.3763, lng: 8.5496, rank: 60, gpa: 3.6 },
  { slug: "hku-space-cuhk", name: "Chinese University of Hong Kong", country: "Hong Kong SAR", cc: "HK", city: "Hong Kong", region: "Asia", web: "https://cuhk.edu.hk", desc: "Green hills, colleges, and Asia's best business school pipeline — CUHK's MBA and medicine rank with the region's finest.", founded: 1963, size: "25,000 students", acc: 30, tIntl: 20000, tLocal: 42100, living: 15000, langs: ["English", "Cantonese", "Mandarin"], fields: ["Business Administration", "Medicine", "Communication", "Computer Science"], deadlines: [{ intake: "Fall 2026", date: "2026-01-10", note: "Early round Nov 15" }], tests: ["IELTS 6.0 / TOEFL 80", "SAT/IB/A-Level"], visa: "Student visa via CUHK.", lat: 22.4196, lng: 114.2073, rank: 36, gpa: 3.7, sat: 1420 },
];

type S = {
  name: string; provider: string; kind: string; amount: number; recurring: boolean;
  deadline?: string; countries?: string[]; fields?: string[]; levels?: string[];
  gpa?: number; essay: boolean; desc: string; url: string; uniSlug?: string;
};
const SCHOLARSHIPS: S[] = [
  { name: "Fulbright Foreign Student Program", provider: "US Dept. of State", kind: "merit", amount: 55000, recurring: true, deadline: "2026-05-31", countries: [], levels: ["master", "phd"], gpa: 3.4, essay: true, desc: "The flagship US government fellowship funding graduate study for international students — tuition, stipend, flights, insurance.", url: "https://foreign.fulbrightonline.org" },
  { name: "DAAD EPOS Scholarships", provider: "DAAD (Germany)", kind: "merit", amount: 26000, recurring: true, deadline: "2026-10-31", levels: ["master", "phd"], gpa: 3.2, essay: true, desc: "Development-related postgraduate courses in Germany: €992/month master stipend, tuition covered, 2 years.", url: "https://www.daad.de" },
  { name: "Chevening Scholarship", provider: "UK FCDO", kind: "merit", amount: 45000, recurring: true, deadline: "2025-11-05", levels: ["master"], gpa: 3.3, essay: true, desc: "Fully-funded one-year UK master's for future leaders: fees, stipend, flights. Leadership essays decide.", url: "https://chevening.org" },
  { name: "Erasmus Mundus Joint Masters", provider: "European Commission", kind: "merit", amount: 49000, recurring: true, deadline: "2026-01-15", levels: ["master"], gpa: 3.3, essay: true, desc: "Study in 2–3 European countries with full EU funding: €1,400/month, tuition, travel. Consortium-specific deadlines vary.", url: "https://erasmus-plus.ec.europa.eu" },
  { name: "MEXT Undergraduate Scholarship", provider: "Government of Japan", kind: "merit", amount: 20000, recurring: true, deadline: "2026-05-20", levels: ["bachelor"], essay: true, desc: "Full Japanese government funding: tuition, ¥117k/month, flights. Embassy recommendation route with exams in May–June.", url: "https://www.studyinjapan.go.jp" },
  { name: "Schwarzman Scholars", provider: "Tsinghua University", kind: "merit", amount: 75000, recurring: true, deadline: "2025-09-24", levels: ["master"], gpa: 3.5, essay: true, desc: "One-year Master's in Global Affairs at Tsinghua, Beijing — all expenses, mentorship, and a global cohort of 150.", url: "https://www.schwarzmanscholars.org" },
  { name: "Rhodes Scholarship", provider: "Rhodes Trust, Oxford", kind: "merit", amount: 70000, recurring: true, deadline: "2026-07-31", levels: ["master", "phd"], gpa: 3.7, essay: true, desc: "The oldest graduate scholarship: 2–3 years at Oxford, all costs, for ~100 scholars chosen across constituencies.", url: "https://www.rhodeshouse.ox.ac.uk" },
  { name: "Gates Cambridge Scholarship", provider: "Gates Cambridge Trust", kind: "merit", amount: 65000, recurring: true, deadline: "2025-12-03", levels: ["master", "phd"], gpa: 3.7, essay: true, desc: "Full cost of postgraduate study at Cambridge plus family and fieldwork allowances, ~75 per year.", url: "https://www.gatescambridge.org" },
  { name: "Orange Knowledge / OTS", provider: "Nuffic (Netherlands)", kind: "need", amount: 18000, recurring: true, deadline: "2026-02-01", levels: ["master"], gpa: 3.0, essay: true, desc: "Dutch Orange Tulip Scholarships for students from selected countries — partial to full fee waivers at partner universities.", url: "https://www.studyinnl.org" },
  { name: "Vanier Canada Graduate Scholarships", provider: "Government of Canada", kind: "merit", amount: 40000, recurring: true, deadline: "2026-10-01", levels: ["phd"], gpa: 3.6, essay: true, desc: "CAD $50,000/year for three years — Canada's premier doctoral award, nominated by the university.", url: "https://vanier.gc.ca" },
  { name: "Australia Awards Scholarships", provider: "Australian Government", kind: "need", amount: 50000, recurring: true, deadline: "2026-04-30", levels: ["master", "phd"], gpa: 3.0, essay: true, desc: "Full funding for students from partner countries in Asia-Pacific, Africa, Middle East: tuition, living, travel, health cover.", url: "https://www.dfat.gov.au" },
  { name: "KAUST Fellowship", provider: "KAUST (Saudi Arabia)", kind: "merit", amount: 45000, recurring: true, deadline: "2026-06-15", levels: ["master", "phd"], gpa: 3.4, essay: false, desc: "All admits receive full fellowship: tuition, $20–30k stipend, housing on the Red Sea campus.", url: "https://admissions.kaust.edu.sa" },
  { name: "Emirates – NYUAD Global Reach", provider: "NYU Abu Dhabi", kind: "need", amount: 70000, recurring: true, deadline: "2026-01-05", levels: ["bachelor"], essay: true, desc: "Need-based aid at NYUAD covering tuition, housing and flights — nearly all international students receive it.", url: "https://nyuad.nyu.edu", uniSlug: "nyu-abu-dhabi" },
  { name: "NUS Global Merit Scholarship", provider: "National University of Singapore", kind: "merit", amount: 38000, recurring: true, deadline: "2026-02-21", levels: ["bachelor"], gpa: 3.8, essay: true, desc: "Covers tuition (after grant) plus living allowance for outstanding incoming undergraduates; bond applies to tuition grant.", url: "https://www.nus.edu.sg", uniSlug: "nus" },
  { name: "ETH Excellence Scholarship", provider: "ETH Zürich", kind: "merit", amount: 15000, recurring: true, deadline: "2025-12-15", levels: ["master"], gpa: 3.7, essay: true, desc: "CHF 12,000/semester plus fee waiver for top master's admits to ETH.", url: "https://ethz.ch", uniSlug: "eth-zurich" },
  { name: "Imperial President's Scholarship", provider: "Imperial College London", kind: "merit", amount: 42000, recurring: true, deadline: "2026-01-29", levels: ["bachelor", "master"], gpa: 3.8, essay: true, desc: "Full tuition + stipend for exceptional STEM students; separate application after offer.", url: "https://imperial.ac.uk", uniSlug: "imperial" },
  { name: "Mastercard Foundation Scholars", provider: "Mastercard Foundation", kind: "need", amount: 60000, recurring: true, deadline: "2026-01-10", countries: ["Ghana", "Nigeria", "Kenya", "Uganda", "Rwanda", "Zambia", "Zimbabwe", "Malawi", "Senegal", "Egypt"], levels: ["bachelor"], essay: true, desc: "Comprehensive support for African students with financial need at partner universities (Ashesi, EARTH, McGill, UBC, Toronto, Edinburgh).", url: "https://mastercardfdn.org", uniSlug: "ashesi" },
  { name: "Aga Khan Foundation ISP", provider: "Aga Khan Foundation", kind: "need", amount: 30000, recurring: true, deadline: "2026-03-31", countries: ["Pakistan", "Kenya", "Tanzania", "Uganda", "Afghanistan", "Tajikistan", "Kyrgyzstan", "Egypt", "Syria"], levels: ["master", "phd"], gpa: 3.3, essay: true, desc: "50% grant / 50% loan for postgraduate study for outstanding students from selected countries.", url: "https://www.akdn.org" },
  { name: "IIT-B International Undergrad Aid", provider: "IIT Bombay", kind: "need", amount: 12000, recurring: false, deadline: "2026-04-30", levels: ["bachelor"], fields: ["Computer Science", "Engineering"], essay: false, desc: "Tuition waivers and partial aid for international-channel admits to IIT Bombay undergraduate programs.", url: "https://iitb.ac.in", uniSlug: "iit-bombay" },
  { name: "Erasmus+ Short Mobility Grants", provider: "European Commission", kind: "merit", amount: 4000, recurring: false, deadline: "2026-03-15", levels: [], essay: false, desc: "Blended intensive programmes & short mobilities for EU and partner-country students: €79/day travel support.", url: "https://erasmus-plus.ec.europa.eu" },
];

const WIKI = [
  { slug: "us-admissions-101", title: "US Admissions 101: holistic review demystified", category: "systems", body: "US universities read applications holistically: academics (grades + rigor), tests, essays, activities, recommendations, and context.\n\n**Academics.** Admissions officers look at your transcript *in the context of your school*. If your school offers 3 AP classes and you took all 3, that is rigor. Convert your grades honestly — the cross-system converter in Tools shows how US counselors will read your percentage, IB or A-Level results.\n\n**Essays.** The personal statement is your voice, not a thesaurus exercise. Small, specific stories beat grand claims. The AI essay coach can critique structure and specificity — but the story must be yours.\n\n**Activities.** Depth over breadth: two commitments with real impact read stronger than ten membership badges.\n\n**Context matters.** A 1380 SAT from a school where the average is 950 tells a different story than a 1500 from a school where the average is 1550. Many US universities are test-optional, but a strong score still helps at scholarship stages." },
  { slug: "uk-ucas-guide", title: "UCAS & the UK: one course, one statement", category: "systems", body: "You apply to up to 5 *courses* (not universities) through UCAS with **one personal statement** — so it must explain why you love the subject, not why you love a particular university.\n\nKey dates: Oxford and Cambridge and most medicine courses close **15 October**; other courses have a late-January equal-consideration deadline.\n\nPredicted grades drive offers. References matter. Admissions tests (MAT, TSA, LNAT, UCAT) and interviews are decisive at Oxbridge and Imperial.\n\nOffers are conditional on final exam results — IB 38+, A-Levels A*AA, or national equivalents. Firm/insurance choice strategy: pick an insurance offer whose conditions you will comfortably clear." },
  { slug: "germany-ap-guide", title: "Germany: tuition-free study, blocked accounts & uni-assist", category: "visa", body: "Public German universities charge no tuition (a semester fee of €150–350). But \"free\" comes with paperwork:\n\n1. **Uni-assist VPD** — most universities require a preliminary review documentation (VPD) of your certificates. Start 8+ weeks before deadlines.\n2. **Blocked account** — you must show ~€11,904/year in a blocked account (Sperrkonto) for the visa.\n3. **Aptitude tests** — TUM, RWTH and others run subject aptitude assessments before admission.\n4. **Language** — bachelor degrees generally require German C1; many master's programs are fully English-taught (IELTS 6.5).\n\nAfter graduating you get an 18-month job-seeking residence permit — one of Europe's most generous." },
  { slug: "scholarship-essays", title: "Scholarship essays that actually win", category: "essays", body: "Committees read 500+ essays. They remember one thing: specificity.\n\n- Open in a scene, not a summary. \"The generator coughed at 2 a.m.\" beats \"I am passionate about engineering.\"\n- Show the *so what*: what changed because you acted?\n- Quantify honestly — 40 students, 3 prototypes, 11% improvement.\n- Name the community that shaped you; scholarship committees fund trajectories, not trophies.\n- Answer the actual question. If the prompt asks about leadership, do not write a travel diary.\n\nUse the essay coach for rubric feedback (hook, structure, specificity, voice, grammar). It will refuse to write the essay — that is the point." },
  { slug: "student-visa-primer", title: "Student visa primer: F-1, Student Route, X1, Subclass 500", category: "visa", body: "**US F-1.** I-20 from the university → SEVIS fee ($350) → DS-160 → interview. Prepare a 90-second answer for 'why this university'. OPT gives 12 months of work rights, STEM programs add 24.\n\n**UK Student Route.** CAS letter → financial proof (28 days seasoned) → IHS fee. Graduate Route: 2 years of work rights (3 for PhD).\n\n**China X1.** JW202/Admission letter → physical exam → visa. Renew yearly.\n\n**Australia Subclass 500.** GTE (Genuine Student) statement is the decisive document — write it like an essay.\n\n**Netherlands & Nordics.** The university applies for your residence permit; you prove funds (Nordics: ~€1,000/month).\n\nGolden rule: financial documents must show *seasoned* funds — money that has sat still for 28+ days. Sudden large deposits trigger refusals." },
  { slug: "interview-prep", title: "Interview prep: from Oxbridge tutorials to alumni chats", category: "interviews", body: "University interviews come in three flavors:\n\n1. **Academic (Oxbridge, medicine, some engineering).** They teach you something and watch how you think. Practice narrating your reasoning out loud; being coachable matters more than being right.\n2. **Motivational (US alumni interviews, NYUAD, Schwarzman).** Why this place, why now, what will you contribute. Have three specific reasons — a professor's lab, a student group, a course that exists nowhere else.\n3. **Technical (KAIST, EPFL some MSc).** Fundamentals under pressure. Re-derive, don't recite.\n\nRun the mock interviewer in the AI Counselor — it pulls per-university question banks and gives feedback on structure, clarity and confidence." },
  { slug: "deadline-triage", title: "Deadline triage: surviving a stack of deadlines", category: "systems", body: "When 5 deadlines land within 3 weeks, triage:\n\n- **Rank by reversibility.** A missed scholarship deadline (recurring next year, but you lose a year) outranks a program with a later second round.\n- **Batch by document.** Essays and recommendations are the bottleneck — one strong essay skeleton can be tailored three ways; recommender letters need 4+ weeks of lead time.\n- **Protect the top 2.** Your first-choice early option and your full-ride scholarship applications deserve 60% of your remaining effort.\n\nThe Command Center's prioritizer implements this logic — when it says order matters, believe it." },
];

/**
 * Single-flight guard: the CLI wrapper (prisma/seed.ts) and this module's own
 * direct-invocation check can both fire in the same process — without this
 * they race on the deleteMany→create sequence and die on unique constraints.
 */
let seedRunPromise: Promise<void> | null = null;

export function runSeed(): Promise<void> {
  if (!seedRunPromise) {
    seedRunPromise = doRunSeed().catch((e) => { seedRunPromise = null; throw e; });
  }
  return seedRunPromise;
}

async function doRunSeed() {
  console.log("Seeding UniPath…");
  await db.notification.deleteMany(); await db.badge.deleteMany(); await db.rsvp.deleteMany();
  await db.message.deleteMany(); await db.conversation.deleteMany(); await db.follow.deleteMany();
  await db.like.deleteMany(); await db.bookmark.deleteMany(); await db.comment.deleteMany();
  await db.post.deleteMany(); await db.portfolioEntry.deleteMany(); await db.aiSession.deleteMany();
  await db.roadmap.deleteMany(); await db.recommender.deleteMany(); await db.docReview.deleteMany(); await db.vaultDoc.deleteMany();
  await db.task.deleteMany(); await db.application.deleteMany(); await db.offer.deleteMany(); await db.studyPact.deleteMany();
  await db.roadmapProposal.deleteMany();
  await db.mentorship.deleteMany(); await db.sharedLink.deleteMany();
  await db.dataFlag.deleteMany();
  await db.wellbeingCheckIn.deleteMany();
  await db.counselorNote.deleteMany(); await db.rosterLink.deleteMany(); await db.roommateProfile.deleteMany();
  await db.scholarship.deleteMany();
  await db.university.deleteMany(); await db.wikiArticle.deleteMany(); await db.dailyActivity.deleteMany();
  await db.session.deleteMany(); await db.user.deleteMany();

  const now0 = Date.now();
  // DATA-001 root-cause fix: rolling a deadline forward MUST relabel its intake
  // year. The old roll() moved a 2026-01-01 "Fall 2026" deadline to 2027-01-01
  // while keeping the "Fall 2026" label — the exact systematic intake/deadline
  // conflict the external audit found across 64 live records (a 2027-dated
  // autumn deadline is the Fall 2027 cycle). Corrections are recorded in the
  // per-university changeLog — never silently rewritten.
  const rollDeadline = (d: { intake: string; date: string; note: string }) => {
    let date = new Date(d.date);
    let yearsRolled = 0;
    while (date.getTime() < now0) {
      date.setFullYear(date.getFullYear() + 1);
      yearsRolled++;
    }
    let intake = d.intake;
    const intakeYear = parseInt((d.intake.split(" ").pop() ?? ""), 10);
    if (yearsRolled > 0 && Number.isFinite(intakeYear)) {
      intake = d.intake.replace(String(intakeYear), String(intakeYear + yearsRolled));
    }
    const iso = date.toISOString().slice(0, 10);
    return { deadline: { intake, date: iso, note: d.note }, original: d, yearsRolled };
  };

  // Data-provenance: deterministic per-slug verification dates. Most profiles
  // were checked within the last ~10 months; every 9th (by index) is left
  // deliberately stale (>13 months) so the UI's stale-data warning is a real,
  // observable behavior — not a dead pattern.
  const daysAgoIso = (days: number) => new Date(now0 - days * 86400000).toISOString();
  const STALE_EVERY = 9;
  const verifiedAtFor = (slug: string, idx: number) => {
    let h = 0;
    for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) % 997;
    const ageDays = idx % STALE_EVERY === STALE_EVERY - 1 ? 400 + (h % 120) : 14 + (h % 290);
    return new Date(daysAgoIso(ageDays));
  };

  // Requirement-change detection: a handful of profiles carry recorded changes
  // between verifications. Alternate entries are recent (<120 days) so the
  // "what changed" surfaces are observably live, and older ones show history.
  // All fictional-but-plausible, consistent with the open-data disclaimer.
  const CHANGE_SPECS: Record<string, { summary: string; fields: string[] }[]> = {
    mit: [{ summary: "International tuition updated for the coming academic year.", fields: ["tuitionIntl"] }],
    asu: [{ summary: "DET 105+ added as an accepted English-test alternative.", fields: ["tests"] }],
    oxford: [{ summary: "Living-cost estimate raised after the annual student-survey update.", fields: ["livingCost"] }],
    tum: [{ summary: "Blocked-account figure follows the revised federal rate.", fields: ["visaNotes"] }],
    "u-amsterdam": [{ summary: "Numerus fixus application deadline moved one week earlier.", fields: ["deadlines"] }],
    toronto: [{ summary: "International tuition band revised upward for new intakes.", fields: ["tuitionIntl"] }],
    waterloo: [{ summary: "AIF submission window now opens two weeks earlier.", fields: ["deadlines"] }],
  };
  const changeLogFor = (slug: string, idx: number) => {
    const spec = CHANGE_SPECS[slug];
    if (!spec) return [];
    const ageDays = idx % 2 === 0 ? 24 + (idx % 5) * 8 : 170 + (idx % 6) * 25;
    return spec.map((s, i) => ({
      date: daysAgoIso(ageDays + i * 55).slice(0, 10),
      summary: s.summary,
      fields: s.fields,
    }));
  };

  for (const [idx, u] of UNIVERSITIES.entries()) {
    const rolledDeadlines = u.deadlines.map(rollDeadline);
    // DATA-001: transparent corrections — every rolled intake label gets a
    // changeLog entry so the audit trail shows what changed and why.
    const corrections = rolledDeadlines
      .filter((r) => r.yearsRolled > 0)
      .map((r, i) => ({
        date: daysAgoIso(i).slice(0, 10),
        summary: `Intake label corrected at data review: deadline ${r.deadline.date} belongs to the ${r.deadline.intake} cycle (was labelled '${r.original.intake}').`,
        fields: ["deadlines"],
      }));
    const baseLog = changeLogFor(u.slug, idx);
    const changeLog = [...baseLog, ...corrections];
    await db.university.create({ data: {
      slug: u.slug, name: u.name, country: u.country, countryCode: u.cc, city: u.city, region: u.region,
      website: u.web, description: u.desc, founded: u.founded, size: u.size, acceptanceRate: u.acc,
      tuitionIntl: u.tIntl, tuitionLocal: u.tLocal, livingCost: u.living, currency: "USD",
      languages: JSON.stringify(u.langs), fields: JSON.stringify(u.fields),
      deadlines: JSON.stringify(rolledDeadlines.map((r) => r.deadline)), tests: JSON.stringify(u.tests), visaNotes: u.visa,
      lat: u.lat, lng: u.lng, ranking: u.rank, avgGpa: u.gpa, avgSat: u.sat ?? 0,
      verifiedAt: verifiedAtFor(u.slug, idx),
      changeLog: JSON.stringify(changeLog),
    }});
  }
  console.log(`  universities: ${UNIVERSITIES.length}`);

  for (const s of SCHOLARSHIPS) {
    let uniId: string | null = null;
    if (s.uniSlug) { const u = await db.university.findUnique({ where: { slug: s.uniSlug } }); uniId = u?.id ?? null; }
    await db.scholarship.create({ data: {
      name: s.name, provider: s.provider, kind: s.kind, amount: s.amount, recurring: s.recurring,
      deadline: s.deadline ? new Date(now0 + (1 + (SCHOLARSHIPS.indexOf(s) % 8)) * 30 * 86400000) : null,
      countryEligibility: JSON.stringify(s.countries ?? []), fields: JSON.stringify(s.fields ?? []),
      levels: JSON.stringify(s.levels ?? []), minGpa: s.gpa ?? 0, needsEssay: s.essay,
      description: s.desc, url: s.url, universityId: uniId,
    }});
  }
  console.log(`  scholarships: ${SCHOLARSHIPS.length}`);

  for (const w of WIKI) {
    await db.wikiArticle.create({ data: { slug: w.slug, title: w.title, category: w.category, body: w.body } });
  }
  console.log(`  wiki: ${WIKI.length}`);

  const mkUser = async (d: any) => {
    const u = await db.user.create({ data: {
      email: d.email, name: d.name, role: d.role ?? "student", avatarHue: d.hue ?? 160,
      bio: d.bio ?? "", country: d.country ?? "", city: d.city ?? "", languages: JSON.stringify(d.languages ?? []),
      field: d.field ?? "", targetLevel: d.level ?? "", targetCountries: JSON.stringify(d.targetCountries ?? []),
      budgetBand: d.budget ?? "", stage: d.stage ?? "exploring", examTimeline: JSON.stringify(d.exams ?? []),
      grades: JSON.stringify(d.grades ?? {}), tests: JSON.stringify(d.tests ?? []),
      visibility: JSON.stringify(d.visibility ?? { education: "public", goals: "connections", tests: "public", portfolio: "public" }),
      onboarded: true, verified: d.verified ?? "none", streakCount: d.streak ?? 0,
      lastActiveDay: d.streak ? new Date().toISOString().slice(0, 10) : "", mentor: d.mentor ?? false,
      slots: JSON.stringify(d.slots ?? []),
    }});
    return u;
  };

  const amara = await mkUser({ email: "amara@unipath.demo", name: "Amara Okafor", hue: 24, role: "student",
    bio: "Applying CS everywhere from Lagos. Building a college-advising Discord for 3,000 students. CAuchemar of deadlines, optimist by force.",
    country: "Nigeria", city: "Lagos", languages: ["English", "Yoruba", "Igbo"], field: "Computer Science",
    level: "bachelor", targetCountries: ["United States", "Canada", "United Kingdom"], budget: "full-ride",
    stage: "applying", exams: [{ exam: "SAT", date: new Date(now0 - 30 * 86400000).toISOString().slice(0, 10) }, { exam: "IELTS", date: new Date(now0 - 60 * 86400000).toISOString().slice(0, 10) }],
    grades: { system: "pct", value: 92, max: 100 }, tests: [{ exam: "SAT", score: 1510, max: 1600, date: new Date(now0 - 30 * 86400000).toISOString().slice(0, 10) }],
    verified: "student-email", streak: 6, mentor: false });
  const yusuf = await mkUser({ email: "yusuf@unipath.demo", name: "Yusuf Rahimov", hue: 200, role: "student",
    bio: "From Dushanbe → dreaming of TU Delft aerospace. Winter Olympian of deadline sprints.",
    country: "Tajikistan", city: "Dushanbe", languages: ["Tajik", "Russian", "English"], field: "Aerospace Engineering",
    level: "bachelor", targetCountries: ["Netherlands", "Germany", "Turkey"], budget: "medium", stage: "testing",
    exams: [{ exam: "IELTS", date: new Date(now0 + 40 * 86400000).toISOString().slice(0, 10) }], grades: { system: "pct", value: 88, max: 100 },
    tests: [{ exam: "IELTS", score: 7.0, max: 9.0, date: new Date(now0 + 40 * 86400000).toISOString().slice(0, 10) }], verified: "none", streak: 2 });
  const mei = await mkUser({ email: "mei@unipath.demo", name: "Chen Mei-Ling", hue: 340, role: "student",
    bio: "Taipei → applying medicine in the UK & Netherlands. Interview notes hoarder.",
    country: "Taiwan", city: "Taipei", languages: ["Mandarin", "English"], field: "Medicine",
    level: "bachelor", targetCountries: ["United Kingdom", "Netherlands"], budget: "medium", stage: "applying",
    grades: { system: "pct", value: 94, max: 100 }, tests: [{ exam: "IELTS", score: 8.0, max: 9.0 }], verified: "student-email", streak: 11 });
  const diego = await mkUser({ email: "diego@unipath.demo", name: "Diego Fernández", hue: 120, role: "student",
    bio: "Lima. Economics + data. Fulbright or bust (it will not be bust).",
    country: "Peru", city: "Lima", languages: ["Spanish", "English"], field: "Economics",
    level: "master", targetCountries: ["United States", "Spain"], budget: "low", stage: "shortlisting",
    grades: { system: "cgpa10", value: 8.7, max: 10 }, verified: "none", streak: 3 });
  const fatima = await mkUser({ email: "fatima@unipath.demo", name: "Fatima Al-Rashid", hue: 45, role: "alumni",
    bio: "Stanford CS '23 → ML engineer. I review essays on Sunday evenings and I am ruthless about verbs.",
    country: "Jordan", city: "Amman", languages: ["Arabic", "English"], field: "Computer Science",
    level: "bachelor", verified: "alumni", streak: 0, mentor: true,
    slots: [{ when: "Sundays 18:00–20:00 UTC", note: "Essay review, 30-min slots" }] });
  const kofi = await mkUser({ email: "kofi@unipath.demo", name: "Kofi Mensah", hue: 90, role: "alumni",
    bio: "Ashesi '22, now SWE in Accra. Ask me about the Mastercard Foundation scholarship.",
    country: "Ghana", city: "Accra", languages: ["English", "Twi"], field: "Business Administration",
    verified: "alumni", mentor: true, slots: [{ when: "Wednesdays 19:00 UTC", note: "Scholarship strategy" }] });
  const sophie = await mkUser({ email: "sophie@unipath.demo", name: "Sophie Laurent", hue: 260, role: "counselor",
    bio: "School counselor in Lyon, 14 years of UCAS and Common App filings. I count apostrophes.",
    country: "France", city: "Lyon", languages: ["French", "English"], field: "Counseling",
    verified: "counselor" });
  const priya = await mkUser({ email: "priya@unipath.demo", name: "Priya Sharma", hue: 15, role: "student",
    bio: "Jaipur. IB diploma student, 42 predicted. Target: CS at Waterloo or NUS.",
    country: "India", city: "Jaipur", languages: ["Hindi", "English"], field: "Computer Science",
    level: "bachelor", targetCountries: ["Canada", "Singapore"], budget: "medium", stage: "testing",
    grades: { system: "ib", value: 42, max: 45 }, tests: [{ exam: "SAT", score: 1480, max: 1600 }], verified: "student-email", streak: 8 });
  const lucia = await mkUser({ email: "lucia@unipath.demo", name: "Lucía Rocha", hue: 300, role: "student",
    bio: "São Paulo → Bocconi economics. Portunol-ing my way through Italian pre-enrolment.",
    country: "Brazil", city: "São Paulo", languages: ["Portuguese", "English", "Italian"], field: "Economics",
    level: "bachelor", targetCountries: ["Italy", "Netherlands"], budget: "low", stage: "shortlisting",
    grades: { system: "pct", value: 85, max: 100 }, verified: "none", streak: 1 });
  const sarah = await mkUser({ email: "sarah.chen@unipath.demo", name: "Sarah Chen", hue: 180, role: "rep",
    bio: "International admissions officer. Verified representative. AMA host.",
    country: "United States", city: "Boston", languages: ["English", "Mandarin"], field: "Admissions",
    verified: "rep" });
  const olumide = await mkUser({ email: "olumide@unipath.demo", name: "Olumide Adeyemi", hue: 60, role: "student",
    bio: "Recovering perfectionist. Gap year: building an ed-tech side project + retaking SAT.",
    country: "Nigeria", city: "Ibadan", languages: ["English"], field: "Electrical Engineering",
    level: "bachelor", targetCountries: ["United States", "Germany"], budget: "full-ride", stage: "testing",
    exams: [{ exam: "SAT", date: new Date(now0 + 25 * 86400000).toISOString().slice(0, 10) }], grades: { system: "pct", value: 90, max: 100 }, verified: "none", streak: 4 });
  const hana = await mkUser({ email: "hana@unipath.demo", name: "Hana Sato", hue: 220, role: "student",
    bio: "Osaka → ETH robotics (someday). Pomodoro maximalist.",
    country: "Japan", city: "Osaka", languages: ["Japanese", "English"], field: "Robotics",
    level: "master", targetCountries: ["Switzerland", "Sweden"], budget: "medium", stage: "applying",
    grades: { system: "cgpa10", value: 9.1, max: 10 }, verified: "student-email", streak: 14 });
  const USERS = { amara, yusuf, mei, diego, fatima, kofi, sophie, priya, lucia, sarah, olumide, hana };
  console.log(`  users: ${Object.keys(USERS).length}`);

  // Follows — a believable little social graph
  const follows: [keyof typeof USERS, keyof typeof USERS][] = [
    ["yusuf", "amara"], ["mei", "amara"], ["diego", "amara"], ["priya", "amara"], ["lucia", "amara"], ["olumide", "amara"],
    ["amara", "fatima"], ["amara", "kofi"], ["yusuf", "fatima"], ["diego", "fatima"], ["hana", "fatima"],
    ["priya", "kofi"], ["olumide", "kofi"], ["amara", "sophie"], ["mei", "sophie"], ["hana", "sarah"], ["fatima", "amara"], ["kofi", "amara"],
  ];
  for (const [a, b] of follows) {
    if (a !== b) await db.follow.create({ data: { followerId: USERS[a].id, followingId: USERS[b].id } }).catch(() => {});
  }

  // Study pacts — Amara & Olumide hold each other to 45 focused minutes a day
  const monday = (() => { const m = new Date(); const dow = (m.getDay() + 6) % 7; m.setDate(m.getDate() - dow); m.setHours(0, 0, 0, 0); return m; })();
  const dayKey = (offset: number) => { const d = new Date(monday); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
  const dow = (new Date().getDay() + 6) % 7; // 0 = Monday
  // Olumide checked in every day so far (incl. today); Amara checked in on the
  // days before yesterday and took YESTERDAY as a rest day — a dashed ☕ dot in
  // both views. On Mondays (no past days) the rest day is today, which demos
  // the "Resting today" state chip instead.
  const restOffset = Math.max(0, dow - 1);
  const amaraOffs = Array.from({ length: Math.max(0, dow - 1) }, (_, i) => i);
  await db.studyPact.create({ data: {
    goal: "45 focused minutes daily — essays & SAT math",
    initiatorId: olumide.id, partnerId: amara.id, weekStart: monday,
    checkInsInitiator: JSON.stringify(Array.from({ length: dow + 1 }, (_, i) => dayKey(i))),
    checkInsPartner: JSON.stringify(amaraOffs.map((i) => dayKey(i))),
    restDaysPartner: JSON.stringify([dayKey(restOffset)]),
  }});
  // Consented rhythm sharing: both sides opted in, so each sees the other's
  // 7-day mood/energy/load strip in the wellbeing hub. Notes are never shared.
  await db.user.update({ where: { id: amara.id }, data: { moodSharing: true } });
  await db.user.update({ where: { id: olumide.id }, data: { moodSharing: true } });
  await db.notification.create({ data: { userId: olumide.id, kind: "wellbeing", title: "Amara Okafor shared their weekly rhythm with you", body: "A 7-day mood/energy/load trend, shared by choice. Notes are never included — and they can turn it off anytime.", ref: "/wellbeing" } });
  await db.notification.create({ data: { userId: amara.id, kind: "wellbeing", title: "Olumide Adeyemi shared their weekly rhythm with you", body: "A 7-day mood/energy/load trend, shared by choice. Notes are never included — and they can turn it off anytime.", ref: "/wellbeing" } });

  // ——— Feed ———
  const now = Date.now();
  const day = 86400000;
  const posts: any[] = [
    { a: "amara", c: "PSA for everyone drowning in deadlines: batch your essays by *skeleton*, not by school. One strong 'why this field' spine, then tailor 200 words per place. I cut my writing time in half.", tags: ["essays", "strategy"], hue: 24, likes: 34 },
    { a: "fatima", c: "Essay review hour observations: 90% of drafts use 'passionate' in the first paragraph. Your ACTIONS are your passion. Cut the adjective, keep the scene.", tags: ["essays"], hue: 45, likes: 58 },
    { a: "yusuf", c: "TU Delft housing applications open ~4 months before term. I set three reminders and I still nearly missed it. Set yours NOW.", tags: ["netherlands", "housing"], hue: 200, likes: 21 },
    { a: "sarah", c: "Happy to answer anything about how admissions offices actually read applications. AMA — I'll be live in the Events tab Thursday 15:00 UTC.", tags: ["ama"], hue: 180, likes: 77 },
    { a: "priya", c: "Mock interview with the AI interviewer = humbling. It asked me to derive a closed form for a series and I narrated my panic in real time. Practice > vibes.", tags: ["interviews"], hue: 15, likes: 29 },
    { a: "hana", c: "Pomodoro room #studywithhana is open all week — we did 14 rounds yesterday. Come sit with us silently, it's weirdly effective.", tags: ["studying"], hue: 220, likes: 42 },
    { a: "kofi", c: "Mastercard Foundation scholars: the application asks 'describe a challenge'. Do NOT pick 'funding'. Pick a problem you SOLVED something in. Funding is context, not character.", tags: ["scholarships"], hue: 90, likes: 61 },
    { a: "mei", c: "UCAS tip from my counselor: your reference letter takes 3+ weeks to organize through school bureaucracy. Ask your teacher THIS WEEK.", tags: ["uk"], hue: 340, likes: 33 },
    { a: "diego", c: "Currency conversion anxiety is real. Pro tip: build your total-cost table in USD and add a 15% buffer. The cost calculator here does it automatically.", tags: ["finances"], hue: 120, likes: 18 },
    { a: "olumide", c: "Gap year check-in: month 3. SAT up 90 points, side project has 40 users, and I finally understand what 'demonstrated interest' means. No regrets.", tags: ["gap-year"], hue: 60, likes: 25 },
    { a: "lucia", c: "Politecnico di Milano design test prep: they care about PERSPECTIVE SKETCHING, not rendering. Practice 1 sketch a day for a month. That's it. That's the advice.", tags: ["italy", "design"], hue: 300, likes: 16 },
    { a: "sophie", c: "Counselor confessions: the single most common mistake I see is applying to 15 places instead of 8 *chosen* places. Your shortlist should have a reach, a match, and a safe — and you should be able to explain WHY each one is there.", tags: ["strategy"], hue: 260, likes: 88 },
    { a: "amara", c: "Success story: I got into Georgia Tech CS with a full ride (Stamps Scholarship)!\n\nProfile: 92% WAEC, SAT 1510, Discord community of 3,000 students, national robotics medal.\nOutcome: Stamps covers tuition + room + enrichment fund.\nWhat I think did it: the essays were 100% my voice — my counselor read them and said 'I hear Lagos in this'.\nApply anyway. The odds are real but so is the possibility.", tags: ["success", "us"], isStory: true, hue: 24, likes: 156, outcome: JSON.stringify({
      profile: { grades: "92% WAEC", tests: "SAT 1510", highlight: "National robotics medal" },
      outcome: { university: "Georgia Institute of Technology", program: "Computer Science", award: "Stamps Foundation Scholarship (full ride)" },
      reflections: "Started the college Discord because I was lonely in the process — turned out to be my strongest essay material." }) },
    { a: "hana", c: "Success story: ETH Zürich MSc Robotics, with the Excellence Scholarship!\n\nProfile: 9.1/10 CGPA from Osaka, two published workshop papers, robotics club lead.\nOutcome: ETH Excellence Scholarship — CHF 12,000/semester + fee waiver.\nWhat I think did it: my statement of purpose connected my club's failed robot to a real research question.\nApply even when the school scares you. Especially then.", tags: ["success", "europe"], isStory: true, hue: 220, likes: 132, outcome: JSON.stringify({
      profile: { grades: "9.1/10 CGPA", tests: "IELTS 7.5", highlight: "2 workshop papers" },
      outcome: { university: "ETH Zürich", program: "MSc Robotics, Systems and Control", award: "Excellence Scholarship & Opportunity Programme" },
      reflections: "The failed robot was the best paragraph I ever wrote." }) },
    { a: "kofi", c: "Success story: Ashesi University + Mastercard Foundation full scholarship.\n\nProfile: WASSCE 8 A1s from a public school in Kumasi, founded a 12-person study cooperative.\nOutcome: Mastercard Foundation Scholars Program — everything covered, plus a laptop and internship fund.\nWhat I think did it: my challenge essay wasn't about poverty, it was about the cooperative's constitution we argued over for two weeks.\nYour story is already enough. Say it precisely.", tags: ["success", "africa"], isStory: true, hue: 90, likes: 198, outcome: JSON.stringify({
      profile: { grades: "WASSCE 8 A1s", tests: "n/a", highlight: "Study cooperative founder" },
      outcome: { university: "Ashesi University", program: "Business Administration", award: "Mastercard Foundation Scholars Program" },
      reflections: "Two weeks arguing a constitution with 12 friends taught me more than any exam." }) },
    { a: "amara", c: "Weekly thread: drop ONE university you're applying to and ONE thing you love that has nothing to do with rankings. I'll start: Georgia Tech — the InVenture Prize is literally a televised startup competition for students.", tags: ["thread"], hue: 24, likes: 47 },
    { a: "yusuf", c: "Does anyone have the DAAD EPOS essay prompts for this cycle? The portal reorganized and I can't find them. (Anonymous because my current boss follows me here…)", tags: ["germany"], anon: true, hue: 200, likes: 9 },
    { a: "fatima", c: "Reminder: a 'reach' school is a school you'd genuinely attend. If you wouldn't go, it's not a reach, it's a costume.", tags: ["strategy"], hue: 45, likes: 112 },
  ];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const created = await db.post.create({ data: {
      authorId: USERS[p.a as keyof typeof USERS].id, content: p.c, tags: JSON.stringify(p.tags ?? []),
      anonymous: !!p.anon, isStory: !!p.isStory, outcome: p.outcome ?? "", hue: p.hue ?? 160,
      likeCount: p.likes ?? 0, createdAt: new Date(now - (posts.length - i) * day * 0.8),
    }});
    // some likes/comments
    const likers = ["yusuf", "mei", "diego", "priya", "hana", "kofi"].slice(0, (i % 4) + 2);
    for (const l of likers) {
      await db.like.create({ data: { postId: created.id, userId: USERS[l as keyof typeof USERS].id } }).catch(() => {});
    }
    if (i % 3 === 0) {
      await db.comment.create({ data: { postId: created.id, authorId: USERS.yusuf.id, content: "This is exactly what I needed today. Saving." } });
      await db.comment.create({ data: { postId: created.id, authorId: USERS.hana.id, content: "Bookmarking for my whole cohort — sending to three people." } });
    }
    await db.bookmark.create({ data: { postId: created.id, userId: USERS.amara.id } }).catch(() => {});
  }
  console.log(`  posts: ${posts.length}`);

  // ——— Events ———
  const events = [
    { host: "sarah", title: "AMA: How admissions officers read your file (live)", kind: "ama", mode: "online", location: "UniPath Live Room", start: now + 2 * day, end: now + 2 * day + 3600000, tz: "UTC", cap: 500, desc: "Sarah Chen (verified admissions rep) reads three anonymized applications live and narrates the decisions. Bring your questions about holistic review.", tags: ["admissions", "ama"], hue: 180 },
    { host: "hana", title: "Silent pomodoro study room", kind: "study", mode: "online", location: "Study Room A", start: now + 6 * 3600000, end: now + 6 * 3600000 + 2 * 3600000, tz: "UTC", cap: 200, desc: "Four 25-minute rounds, 5-minute breaks. Cameras optional, presence mandatory. We hold each other accountable.", tags: ["studying", "pomodoro"], hue: 220 },
    { host: "fatima", title: "Essay teardown workshop: openers", kind: "webinar", mode: "online", location: "Zoom", start: now + 3 * day, end: now + 3 * day + 3600000, tz: "UTC", cap: 120, desc: "Submit your first paragraph anonymously; we rebuild it live using the hook-structure-specificity rubric.", tags: ["essays"], hue: 45 },
    { host: "kofi", title: "Scholarship strategy circle: Mastercard & need-based aid", kind: "webinar", mode: "online", location: "UniPath Live Room", start: now + 5 * day, end: now + 5 * day + 4500000, tz: "UTC", cap: 90, desc: "Mapping need-based scholarships for African applicants: timelines, recommender prep, and interview practice.", tags: ["scholarships", "africa"], hue: 90 },
    { host: "amara", title: "Lagos applicants meetup (hybrid)", kind: "meetup", mode: "hybrid", location: "Co-Creation Hub, Yaba + online", start: now + 9 * day, end: now + 9 * day + 2 * 3600000, tz: "Africa/Lagos", cap: 60, desc: "In-person in Yaba, streamed for everyone else. SWOT your college list with peers and get a counselor's second opinion.", tags: ["meetup", "lagos"], hue: 24 },
    { host: "sophie", title: "UCAS clinic: personal statement surgery", kind: "webinar", mode: "online", location: "UniPath Live Room", start: now + 12 * day, end: now + 12 * day + 3600000, tz: "UTC", cap: 150, desc: "Bring your UCAS personal statement. We workshop structure for one-subject focus and clear the clichés.", tags: ["uk", "ucas"], hue: 260 },
    { host: "yusuf", title: "Central Asia study-abroad hackathon", kind: "hackathon", mode: "online", location: "Discord Stage", start: now + 15 * day, end: now + 16 * day, tz: "UTC", cap: 300, desc: "48 hours: build tools that help first-generation applicants. Teams of 3–5, mentors from UniPath community.", tags: ["hackathon"], hue: 200 },
    { host: "sarah", title: "Virtual college fair: STEM in North America", kind: "fair", mode: "online", location: "Expo Hall", start: now + 20 * day, end: now + 20 * day + 4 * 3600000, tz: "UTC", cap: 2000, desc: "Meet reps from 30+ universities in themed rooms. Timetables published a week before.", tags: ["fair"], hue: 180 },
  ];
  for (const e of events) {
    const ev = await db.event.create({ data: {
      hostId: USERS[e.host as keyof typeof USERS].id, title: e.title, kind: e.kind, mode: e.mode,
      location: e.location, startAt: new Date(e.start), endAt: new Date(e.end), timezone: e.tz,
      capacity: e.cap, description: e.desc, tags: JSON.stringify(e.tags), hue: e.hue,
    }});
    const rsvpers = ["amara", "yusuf", "mei", "priya", "hana", "diego"].filter(r => r !== e.host).slice(0, 3 + (e.hue % 3));
    for (const r of rsvpers) {
      await db.rsvp.create({ data: { eventId: ev.id, userId: USERS[r as keyof typeof USERS].id, status: "going" } }).catch(() => {});
    }
  }
  console.log(`  events: ${events.length}`);

  // ——— Amara's demo workspace ———
  const gt = await db.university.findUnique({ where: { slug: "georgia-tech" } });
  const waterloo = await db.university.findUnique({ where: { slug: "waterloo" } });
  const delft = await db.university.findUnique({ where: { slug: "tu-delft" } });
  const oxford = await db.university.findUnique({ where: { slug: "oxford" } });
  const asu = await db.university.findUnique({ where: { slug: "asu" } });
  const rel = (days: number) => new Date(now0 + days * 86400000).toISOString().slice(0, 10);
  const apps = [
    { u: gt!, program: "Computer Science", status: "progress", deadline: rel(9), notes: "Need final SAT superscore + counselor rec. Essays drafted.", decision: "none", priority: 2, feeStatus: "unpaid" },
    { u: waterloo!, program: "Software Engineering", status: "submitted", deadline: rel(58), notes: "AIF submitted with Discord community as EC #1.", decision: "none", priority: 1, feeStatus: "paid" },
    { u: delft!, program: "Aerospace Engineering", status: "researching", deadline: rel(11), notes: "Check housing timeline + math test requirement.", decision: "none", priority: 3, feeStatus: "unpaid" },
    { u: oxford!, program: "Computer Science", status: "shortlisted", deadline: rel(13), notes: "MAT registration needed. Tutorial-style interviews to prep.", decision: "none", priority: 4, feeStatus: "waiver-requested" },
    { u: asu!, program: "Computer Science (Barrett Honors)", status: "decision", deadline: rel(90), notes: "New American University Scholarship applied.", decision: "offer", priority: 5, feeStatus: "paid" },
  ];
  for (const a of apps) {
    await db.application.create({ data: {
      userId: amara.id, universityId: a.u.id, program: a.program, degree: "bachelor", intake: "Fall 2027",
      status: a.status, decision: a.decision, deadline: new Date(a.deadline), notes: a.notes, priority: a.priority,
      feeStatus: (a as any).feeStatus ?? "unpaid",
    }});
  }
  // Decision desk: two real-shaped offers so the comparator has something honest to chew on.
  await db.offer.create({ data: {
    userId: amara.id, universityId: asu!.id, program: "Computer Science (Barrett Honors)", degree: "bachelor", intake: "Fall 2027",
    tuition: 33500, living: 14200, currency: "USD",
    scholarshipName: "New American University Scholarship", scholarshipAmount: 15500, scholarshipRenewable: true,
    conditional: false, decision: "pending", decideBy: new Date(now + 21 * day),
    notes: "Award renews with a 3.25 GPA. Housing deadline is separate — mid-May. Emailed honors college about the Halle library study rooms.",
  }});
  await db.offer.create({ data: {
    userId: amara.id, universityId: delft!.id, program: "Aerospace Engineering", degree: "bachelor", intake: "Fall 2027",
    tuition: 21950, living: 13600, currency: "EUR",
    scholarshipName: "Holland Scholarship", scholarshipAmount: 5000, scholarshipRenewable: false,
    conditional: true, decision: "pending", decideBy: new Date(now + 34 * day),
    notes: "Conditional on final WAEC maths mark (≥ 90). One-time payment in year 1 only — student finance won't cover the rest, need the savings plan.",
  }});
  const tasks = [
    { t: "Compare ASU vs Delft on the Decision Desk", due: now + 3 * day, done: false, est: 45, sub: [{ label: "Check renewal GPA thresholds", done: false }, { label: "Call auntie about Phoenix housing", done: false }] },
    { t: "Finalize Common App essay (Lagos in the first line)", due: now + 2 * day, done: false, est: 90, sub: [{ label: "Cut the third paragraph", done: true }, { label: "Voice pass with Fatima", done: false }] },
    { t: "Request transcript from WAEC portal", due: now + 4 * day, done: false, est: 30, sub: [] },
    { t: "Register for MAT (Oxford CS)", due: now + 5 * day, done: false, est: 20, sub: [{ label: "Check test centre list", done: false }] },
    { t: "Delft math self-assessment", due: now + 8 * day, done: false, est: 120, sub: [] },
    { t: "Superscore report to Waterloo", due: now - day, done: true, est: 15, sub: [] },
    { t: "Stamps scholarship: community impact addendum", due: now + 6 * day, done: false, est: 60, sub: [{ label: "Collect Discord metrics", done: true }] },
    // One counselor-assigned task, so the handoff provenance renders on a fresh seed.
    { t: "Send Sophie the ASU scholarship essay draft before Friday", due: now + 2 * day, done: false, est: 30, sub: [], assignedBy: sophie.name, assignedById: sophie.id, detail: "Agreed in our Tuesday session: I want to see the Stamps addendum before you submit — annotations on, rough is fine." },
  ];
  for (const t of tasks) {
    await db.task.create({ data: {
      userId: amara.id, title: t.t, due: new Date(t.due), done: t.done, estimateMins: t.est, subtasks: JSON.stringify(t.sub),
      detail: (t as any).detail ?? "",
      assignedBy: (t as any).assignedBy ?? "", assignedById: (t as any).assignedById ?? "",
      assignedAt: (t as any).assignedBy ? new Date(now - 2 * day) : null,
    } });
  }
  const essayV1 = `The generator coughed twice before it agreed to light our street. In Ojota we called it "NEPA love" — the affection the grid showed us maybe four hours a day. My first engine was born on that budget: a DC motor salvaged from a dead fan, a solar panel bought with two years of lunch money, and a soldering iron I shared with three boys from the next compound.

I am applying to Georgia Tech because the question I could not answer at fifteen still keeps me up: how do you engineer reliability into a grid that was never designed to be reliable? My robotics team's sorting robot won nationals, but the honest detail is that it failed eleven times in the workshop before it worked twice on stage. Georgia Tech's Vertically Integrated Projects would let me keep failing in better company — with power labs, mentors, and teammates who have seen more grids than I have.

What I bring is not just a 3.4 GPA converted from WAEC distinctions. It is a habit of building with whatever is at hand: a coding community of 3,000 students run from a Lagos bedroom; Saturday lessons for 25 kids taught on a whiteboard I painted myself; a robot assembled from e-waste because new parts were a rumour. I want to take that habit to Atlanta, add real power systems to it, and bring it home — because the grid that coughs deserves better than patience. It deserves engineers who grew up waiting for it.`;
  const essayV3 = `The generator coughed before it lit our street, and my first robot was born on that budget: a dead fan's motor, a two-year-hoard of lunch money spent on a solar panel.

I want to study at Georgia Tech because I still can't answer the question from when I was fifteen: how do you engineer reliability into a grid that was never reliable? Our sorting robot failed eleven times in the workshop before working twice on stage. I build with whatever is at hand — a 3,000-student advising community, Saturday lessons for 25 kids, robots from e-waste. Tech would give that habit better tools.`;
  const essayV2 = `Draft 2 (feedback from Mrs. Nwosu applied):\n\nOpening was "I am passionate about engineering." She circled it twice and wrote: "Show us the generator." Rewriting from the scene instead.\n\nKept: the list of things I built. Cut: the paragraph about loving physics since childhood (everyone writes that).\n\nTo do: quantify the Discord numbers, ask Chinedu for the robotics failure count.`;
  const essayDoc = await db.vaultDoc.create({ data: { userId: amara.id, name: "Common App essay — draft 4", kind: "essay", content: sealVault(essayV1), versions: JSON.stringify([
    { content: sealVault(essayV2), savedAt: new Date(now - 7 * day).toISOString() },
    { content: sealVault(essayV3), savedAt: new Date(now - 2 * day).toISOString() },
  ]) } });
  await db.vaultDoc.create({ data: { userId: amara.id, name: "WAEC transcript (certified)", kind: "transcript", content: sealVault(`WEST AFRICAN SENIOR SCHOOL CERTIFICATE — MAY/JUNE 2025
Candidate: Amara Okafor  ·  Centre: Lagos, NG-4021  ·  Certified copy for university submission

EIGHT DISTINCTIONS (A1 equivalent):
  Mathematics                  A1  (96)
  Further Mathematics          A1  (94)
  Physics                      A1  (91)
  Chemistry                    B2  (88)
  Biology                      B3  (84)
  English Language             A1  (92)
  Civic Education              A1  (90)
  Computer Science             A1  (97)

NOTES
- Raw scores verified against WAEC e-results portal (checker PIN 4471-8823-1092).
- Certified true copy stamped by school registrar, 14 Aug 2025.
- US GPA conversion (UniPath reference table, 4.0 scale): 3.48 weighted band — "strong".
- Waterloo requires % grades; superscore best sitting across two sittings where allowed.`) } });
  await db.vaultDoc.create({ data: { userId: amara.id, name: "Activity list — 10 items", kind: "other", content: sealVault(`ACTIVITIES & HONORS — ordered by depth (Common App format, 10 slots)

1. Founder & Lead — CollegePath Discord (2024–present, 12 h/wk)
   Peer-advising community for Nigerian students applying abroad.
   3,000 members · 40 volunteer mentors · weekly essay rooms · 12 AMA sessions.
   Built moderation bot (Python); 3 mentees admitted to top-50 universities.

2. Team Lead — National Robotics Challenge (2025, 8 h/wk in season)
   1st place of 39 teams. Low-cost sorting robot from e-waste parts.
   Led 4-person team; budget: ₦48,000 (~$60). Featured on national TV.

3. Volunteer Tutor — Neighborhood coding hub (2023–2025, 4 h/wk)
   Scratch + Python basics for 25 younger students, every Saturday.
   Wrote a 30-lesson plan; 6 students now build their own games.

4. Founder — "Generator Hours" solar charger project (2024–present)
   $23 solar USB chargers assembled from salvaged parts; sold 61 units
   at cost to neighbors during grid outages. Kept a failure log.

5. Student Rep — School STEM committee (2024–present, 2 h/wk)
   Negotiated Friday lab access for seniors; restart of the robotics club.

6. Essay Room Host — CollegePath (weekly, 2 h/wk)
   Run structured peer-review rooms: hook, structure, specificity, voice.

7. Coursework — MIT OCW 6.0001 Introduction to CS (2024)
   Self-paced; problem sets in Python; certificate of completion.

8. Debate Team — 2nd speaker (2023–2025)
   Regional quarterfinalist; motions on education policy and energy.

9. Photography — documentary side project (ongoing, 1 h/wk)
   "Waiting for NEPA": photo series on nighttime study under lanterns.

10. Language learning — Duolingo French streak (2024–present)
    214-day streak; target B1 before visa interview season.`) } });
  await db.recommender.create({ data: { userId: amara.id, name: "Mrs. Adaeze Nwosu", email: "a.nwosu@school.ng", relationship: "Physics teacher", status: "accepted", due: new Date(now + 10 * day), note: "Wants my activity list + why-GT paragraph." } });
  await db.recommender.create({ data: { userId: amara.id, name: "Mr. Chinedu Eze", email: "c.eze@school.ng", relationship: "Math teacher & robotics coach", status: "requested", due: new Date(now + 12 * day) } });
  const qLabel = (offset: number) => { const d = new Date(now0); d.setMonth(d.getMonth() + offset * 3); return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`; };
  const target = new Date(now0 + 360 * 86400000).toISOString().slice(0, 10);
  await db.roadmap.create({ data: { userId: amara.id, title: "Road to Fall 2027", goal: "CS bachelor's with full-ride funding", targetDate: target, quarters: JSON.stringify([
    { q: qLabel(0), label: "Testing & lists", items: [ { id: "r1", label: "SAT retake — done, 1510", done: true, tag: "tests" }, { id: "r2", label: "Lock final list (8 schools)", done: true, tag: "list" }, { id: "r3", label: "Essay skeletons", done: true, tag: "essays" } ] },
    { q: qLabel(1), label: "Submit everything", items: [ { id: "r4", label: "Common App submission", done: false, tag: "apps" }, { id: "r5", label: "Waterloo AIF polish", done: true, tag: "apps" }, { id: "r6", label: "Delft application", done: false, tag: "apps" }, { id: "r7", label: "Scholarship essays x3", done: false, tag: "money" } ] },
    { q: qLabel(2), label: "Decisions & money", items: [ { id: "r8", label: "Compare offers (offer helper)", done: false, tag: "decisions" }, { id: "r9", label: "Visa prep + financial proof", done: false, tag: "visa" } ] },
    { q: qLabel(3), label: "Launch", items: [ { id: "r10", label: "Housing + flights", done: false, tag: "move" }, { id: "r11", label: "Pre-orientation math bootcamp", done: false, tag: "prep" } ] },
  ]) } });
  await db.portfolioEntry.create({ data: { userId: amara.id, kind: "project", title: "CollegePath Discord", org: "Self-founded", period: "2024 — present", description: "A peer-advising community for Nigerian students applying abroad: 3,000 members, 40 volunteer mentors, weekly essay rooms.", highlights: JSON.stringify(["Built moderation bot in Python", "Organized 12 AMA sessions with admitted students", "3 members admitted to top-50 universities so far"]), url: "https://collegepath.example" } });
  await db.portfolioEntry.create({ data: { userId: amara.id, kind: "award", title: "National Robotics Challenge — 1st place", org: "Lagos Tech Week", period: "2025", description: "Led a 4-person team building a low-cost sorting robot from e-waste parts.", highlights: JSON.stringify(["Defeated 38 teams", "Featured on national TV morning show"]) } });
  await db.portfolioEntry.create({ data: { userId: amara.id, kind: "volunteering", title: "Weekend coding tutor", org: "Neighborhood hub", period: "2023 — 2025", description: "Taught Scratch and Python basics to 25 younger students every Saturday.", highlights: JSON.stringify([]) } });
  await db.aiSession.create({ data: { userId: amara.id, kind: "audit", title: "Profile audit — Feb 19", engine: "heuristic", input: "{}", output: JSON.stringify({ score: 72, factors: [] }) } });

  // streaks & notifications
  for (let i = 0; i < 6; i++) {
    await db.dailyActivity.create({ data: { userId: amara.id, day: new Date(now - i * day).toISOString().slice(0, 10), points: 2 + (i % 3) } });
  }

  // Wellbeing hub — ten days of honest pace check-ins for Amara (incl. today).
  // Values tell a believable story: a heavy patch (4–5d ago), recovery, then a
  // brighter few days — so the insight engine has something true to say.
  const wbDay = (offset: number) => { const d = new Date(now0 - offset * day); d.setHours(12, 0, 0, 0); return d.toISOString().slice(0, 10); };
  const checkIns = [
    { off: 0, mood: 4, energy: 3, load: 4, note: "Deadline triage finally on paper — one thing at a time. Agreed." },
    { off: 1, mood: 4, energy: 4, load: 3, note: "Voice pass with Fatima booked for Sunday. The essay is starting to sound like me." },
    { off: 2, mood: 3, energy: 3, load: 4, note: "WAEC portal queue ate my afternoon. Tomorrow: MAT registration first thing." },
    { off: 3, mood: 3, energy: 2, load: 5, note: "Everything due at once. Walked at sunset instead of doomscrolling — better." },
    { off: 4, mood: 2, energy: 2, load: 5, note: "" },
    { off: 5, mood: 3, energy: 3, load: 4, note: "Asked for help — Mrs. Nwosu moved my rec letter draft date. World did not end." },
    { off: 6, mood: 4, energy: 4, load: 3, note: "" },
    { off: 7, mood: 4, energy: 5, load: 3, note: "Robotics clip from nationals made the school group rounds. Small battery recharge." },
    { off: 8, mood: 3, energy: 3, load: 3, note: "" },
    { off: 9, mood: 3, energy: 4, load: 2, note: "Rest day on purpose. Read two chapters, touched no portal." },
  ];
  for (const c of checkIns) {
    await db.wellbeingCheckIn.create({ data: { userId: amara.id, day: wbDay(c.off), mood: c.mood, energy: c.energy, load: c.load, note: c.note } });
  }
  // Olumide's week (mood-shared with Amara via the pact): started strong,
  // then a heavy patch these last three days — mood low, load climbing. That's
  // the honest story the rest-first nudge reads: not crisis, just a stretch.
  for (const c of [{ off: 0, mood: 2, energy: 2, load: 4 }, { off: 1, mood: 2, energy: 3, load: 5 }, { off: 2, mood: 3, energy: 3, load: 4 }, { off: 4, mood: 5, energy: 4, load: 2 }, { off: 5, mood: 4, energy: 4, load: 3 }, { off: 6, mood: 4, energy: 3, load: 3 }]) {
    await db.wellbeingCheckIn.create({ data: { userId: olumide.id, day: wbDay(c.off), mood: c.mood, energy: c.energy, load: c.load, note: "" } });
  }
  await db.badge.create({ data: { userId: amara.id, code: "onboarded", earnedAt: new Date(now - 20 * day) } });
  await db.badge.create({ data: { userId: amara.id, code: "first-application", earnedAt: new Date(now - 9 * day) } });
  await db.badge.create({ data: { userId: amara.id, code: "streak-7", earnedAt: new Date(now - day) } });
  await db.badge.create({ data: { userId: amara.id, code: "story-shared", earnedAt: new Date(now - 5 * day) } });
  await db.badge.create({ data: { userId: amara.id, code: "self-aware", earnedAt: new Date(now - 4 * day) } });
  await db.notification.createMany({ data: [
    { userId: amara.id, kind: "like", title: "Fatima Al-Rashid liked your post", body: "Batch your essays by skeleton…", ref: "community" },
    { userId: amara.id, kind: "deadline", title: "2 deadlines within 14 days", body: "Georgia Tech (Jan 6) and Waterloo AIF follow-up (Feb 1)", ref: "applications" },
    { userId: amara.id, kind: "event", title: "AMA starts in 2 days", body: "How admissions officers read your file", ref: "events" },
    { userId: amara.id, kind: "badge", title: "Badge earned: 7-day streak", body: "Consistency compounds. Keep the chain alive.", ref: "profile" },
    { userId: yusuf.id, kind: "follow", title: "Amara Okafor joined your network", body: "You have 3 mutual connections", ref: "people" },
  ]});
  // Mei's letter of intent — exists so Sophie's desk has a pending draft review
  const meiLoi = await db.vaultDoc.create({ data: { userId: mei.id, name: "MSc CS letter of intent — ETH", kind: "loi", content: sealVault(`Dear Admissions Committee,

I finished my bachelor's in software engineering at Zhejiang University in June, and I did the honest thing with the year that followed: I worked. Twelve months at a Hangzhou fintech taught me what lectures could not — what it means to keep a payment system alive when millions of people are awake and spending. Our reconciliation job once failed at 2 a.m. because two timezones disagreed about when a day ends; I fixed it, then wrote the team's first runbook so the next engineer would not learn it the way I did.

I am applying to the ETH MSc in Computer Science because distributed systems is where my curiosity has settled, not where it started. The profiling course work of Prof. Alonso's group — and the D-INFK culture of building systems that survive contact with real traffic — is the environment where I want to test what I learned in production. After the runbook incident, I read every paper on clock synchronization I could find, and I want three semesters of being surrounded by people who ask harder versions of that question.

What I ask of the committee is a reading of my trajectory, not my start: a strong record, a year of real failures, and a precise idea of what I still need to learn.`) } });

  // ——— Chat conversations (realistic, not lorem) ———
  const conv1 = await db.conversation.create({ data: { userAId: amara.id, userBId: fatima.id } });
  await db.message.createMany({ data: [
    { conversationId: conv1.id, senderId: amara.id, content: "Fatima! Could you look at my GT 'why CS' paragraph this weekend?", createdAt: new Date(now - 26 * 3600000) },
    { conversationId: conv1.id, senderId: fatima.id, content: "Send it over. Fair warning: I will ask what 'passionate about technology' actually MEANS.", createdAt: new Date(now - 25 * 3600000), readAt: new Date(now - 24 * 3600000) },
    { conversationId: conv1.id, senderId: amara.id, content: "New draft is up in my vault — 'The generator coughed twice…' opening. Also applying the skeleton method you posted!", createdAt: new Date(now - 3 * 3600000) },
  ]});
  const conv2 = await db.conversation.create({ data: { userAId: amara.id, userBId: yusuf.id } });
  await db.message.createMany({ data: [
    { conversationId: conv2.id, senderId: yusuf.id, content: "Did you see the Delft housing thread? We should both set reminders.", createdAt: new Date(now - 50 * 3600000) },
    { conversationId: conv2.id, senderId: amara.id, content: "Added it to my roadmap. Also — mutual accountability? Daily check-in until our deadlines?", createdAt: new Date(now - 49 * 3600000), readAt: new Date(now - 48 * 3600000) },
    { conversationId: conv2.id, senderId: yusuf.id, content: "Deal. Tomorrow 07:00 UTC, kanban screenshots, no excuses 🫡", createdAt: new Date(now - 47 * 3600000) },
  ]});
  const conv3 = await db.conversation.create({ data: { userAId: amara.id, userBId: priya.id } });
  await db.message.create({ data: { conversationId: conv3.id, senderId: priya.id, content: "Your Stamps story gave me chills. What did the interview round look like?" } });

  // ——— Counselor desk seed: Sophie's caseload ———
  // Other students get real-shaped workspaces so the desk computes honest stats.
  const tum = await db.university.findUnique({ where: { slug: "tum" } });
  const rwth = await db.university.findUnique({ where: { slug: "rwth" } });
  const imperial = await db.university.findUnique({ where: { slug: "imperial" } });
  const uva = await db.university.findUnique({ where: { slug: "u-amsterdam" } });
  const nus = await db.university.findUnique({ where: { slug: "nus" } });
  const bocconi = await db.university.findUnique({ where: { slug: "bocconi" } });
  const eth = await db.university.findUnique({ where: { slug: "eth-zurich" } });
  const kth = await db.university.findUnique({ where: { slug: "kth" } });
  const otherApps: { user: any; u: any; program: string; status: string; decision?: string; deadline: string | null; priority: number; degree?: string }[] = [
    { user: yusuf, u: delft!, program: "Aerospace Engineering", status: "progress", deadline: rel(11), priority: 1 },
    { user: yusuf, u: tum!, program: "Aerospace Engineering", status: "researching", deadline: rel(40), priority: 2 },
    { user: yusuf, u: rwth!, program: "Mechanical Engineering", status: "shortlisted", deadline: rel(75), priority: 3 },
    { user: mei, u: imperial!, program: "Medicine (MBBS)", status: "progress", deadline: rel(6), priority: 1 },
    { user: mei, u: oxford!, program: "Medicine", status: "submitted", deadline: rel(20), priority: 2 },
    { user: mei, u: uva!, program: "Medicine", status: "shortlisted", deadline: rel(95), priority: 3 },
    { user: priya, u: waterloo!, program: "Software Engineering", status: "progress", deadline: rel(30), priority: 1 },
    { user: priya, u: nus!, program: "Computer Science", status: "researching", deadline: rel(60), priority: 2 },
    { user: lucia, u: bocconi!, program: "Economics & Management", status: "progress", deadline: rel(14), priority: 1 },
    { user: olumide, u: asu!, program: "Electrical Engineering", status: "progress", deadline: rel(45), priority: 1 },
    { user: olumide, u: gt!, program: "Electrical Engineering", status: "shortlisted", deadline: rel(80), priority: 2 },
    { user: hana, u: eth!, program: "Robotics, Systems & Control (MSc)", status: "submitted", deadline: rel(50), priority: 1, degree: "master" },
    { user: hana, u: kth!, program: "Computer Science (MSc)", status: "submitted", deadline: rel(35), priority: 2, degree: "master" },
  ];
  for (const a of otherApps) {
    await db.application.create({ data: {
      userId: a.user.id, universityId: a.u.id, program: a.program, degree: a.degree ?? "bachelor", intake: "Fall 2027",
      status: a.status, decision: a.decision ?? "none", deadline: a.deadline ? new Date(a.deadline) : null, priority: a.priority,
      notes: "Seeded workspace — part of the demo caseload.",
    }});
  }
  // A couple of real tasks: mei has an overdue one (fires an honest signal on the desk).
  await db.task.create({ data: { userId: mei.id, title: "Imperial reference request follow-up", due: new Date(now0 - 2 * 86400000), estimateMins: 15, subtasks: "[]" } });
  await db.task.create({ data: { userId: mei.id, title: "Book UCAT practice slot", due: new Date(now0 + 3 * 86400000), estimateMins: 20, subtasks: "[]" } });
  await db.task.create({ data: { userId: yusuf.id, title: "Delft math self-assessment", due: new Date(now0 + 5 * 86400000), estimateMins: 120, subtasks: "[]" } });
  await db.task.create({ data: { userId: hana.id, title: "ETH blocked-account appointment", due: new Date(now0 + 6 * 86400000), estimateMins: 45, subtasks: "[]" } });
  // Mei's wellbeing week: a heavy patch the desk pulse will reflect.
  for (const c of [{ off: 1, mood: 2, energy: 2, load: 5 }, { off: 2, mood: 3, energy: 3, load: 4 }, { off: 4, mood: 2, energy: 2, load: 5 }, { off: 6, mood: 3, energy: 3, load: 3 }]) {
    await db.wellbeingCheckIn.create({ data: { userId: mei.id, day: wbDay(c.off), mood: c.mood, energy: c.energy, load: c.load, note: "" } });
  }

  const roster: { student: any; flag: string; notes: { body: string; pinned?: boolean; daysAgo: number }[] }[] = [
    { student: amara, flag: "celebrate", notes: [
      { body: "Final list is disciplined: 8 schools, each with a stated reason. Offer from ASU in hand — walked her through the renewable-scholarship math on the Decision Desk. Watch the Delft condition (WAEC maths ≥ 90).", pinned: true, daysAgo: 2 },
      { body: "Discussed gap between SAT sitting and transcript. Superscore plan agreed.", daysAgo: 16 },
    ]},
    { student: mei, flag: "watch", notes: [
      { body: "Overdue reference follow-up + Imperial 6 days out. We broke it into two calls this week. Wellbeing pulse heavy for 10+ days — agreed she drops to 6 schools if load stays above 4.", pinned: true, daysAgo: 1 },
      { body: "Interview practice booked for Sunday. UCAT arithmetic still the weak spot.", daysAgo: 9 },
    ]},
    { student: yusuf, flag: "none", notes: [
      { body: "Aerospace focus is consistent across all three applications. IELTS sitting in 40 days — plan: two mock reports per week. Warned about Delft housing waitlists.", daysAgo: 4 },
    ]},
    { student: priya, flag: "none", notes: [
      { body: "42 IB predicted puts Waterloo SE in range. Wants to co-apply for NUS CS scholarship — deadline math done together.", daysAgo: 7 },
    ]},
    { student: lucia, flag: "none", notes: [
      { body: "Bocconi round 4. Pre-enrolment documents checklist sent. Budget plan reviewed — needs the DSU waiver research.", daysAgo: 11 },
    ]},
    { student: olumide, flag: "none", notes: [
      { body: "Gap-year narrative now an asset, not an apology: ed-tech project + SAT retake. EE list final after GT visit.", daysAgo: 13 },
    ]},
    { student: hana, flag: "none", notes: [
      { body: "Two MSc submissions in. Blocked-account appointment pending — flagged the quota-limited Swiss permit. Pomodoro maximalist, her words.", daysAgo: 6 },
    ]},
  ];
  for (const r of roster) {
    const link = await db.rosterLink.create({ data: { counselorId: sophie.id, studentId: r.student.id, flag: r.flag } });
    for (const n of r.notes) {
      await db.counselorNote.create({ data: { linkId: link.id, body: n.body, pinned: !!n.pinned, createdAt: new Date(now0 - n.daysAgo * 86400000) } });
    }
  }

  // ——— Counselor roadmap plan: Sophie proposes the final-stretch plan to
  // Amara after their session — PENDING, so the student-side banner and the
  // desk's "plan" chip + signal all have something true to show.
  {
    const tpl = PLAN_TEMPLATES.find((t) => t.id === "final-stretch")!;
    await db.roadmapProposal.create({
      data: {
        counselorId: sophie.id, studentId: amara.id,
        templateId: tpl.id, title: tpl.name,
        message: "From today's session: three deadlines inside two weeks, so let's run the whole final stretch as one plan. Import it and reorder anything — it's a checklist, not a contract.",
        payload: JSON.stringify(tpl.quarters.map((q) => ({ q: q.q, label: q.label, items: q.items.map(({ label, tag }) => ({ label, tag })) }))),
        createdAt: new Date(now0 - 3 * 3600000),
      },
    });
    await db.notification.create({ data: {
      userId: amara.id, kind: "plan",
      title: "Sophie Laurent shared a plan: Final stretch — 8 weeks to deadline",
      body: "It's waiting on your Roadmap — read the steps, then add it to your road or pass. Your roadmap only changes if you accept.",
      ref: "roadmap", read: false,
    } });
  }

  // ——— Draft review handoff: a finished round on Amara's essay + one pending ———
  const reviewedRound = await db.docReview.create({ data: {
    docId: essayDoc.id, studentId: amara.id, counselorId: sophie.id,
    requestNote: "Be honest about the ending — does the last line earn its place?",
    status: "reviewed",
    strengths: "The opening scene is doing real work now — the generator is a character, not a metaphor. The Discord numbers (3,000 members, 40 mentors) are concrete and verifiable. Your voice is consistent from first line to last.",
    consider: "The Georgia Tech paragraph names Vertically Integrated Projects but doesn't say what YOU would build inside it — one sentence there would connect the community-building to the labs. The 'grid that coughs' callback lands; don't add a second callback.",
    verdict: "This reads like it could only have been written by the person who ran those Saturday lessons — submit it when the VIP sentence is in.",
    reviewedAt: new Date(now0 - 4 * day), createdAt: new Date(now0 - 5 * day),
  } });
  // Margin notes pinned to exact passages of the finished round — anchors are
  // real quotes from the draft, so they highlight in the shared text.
  await db.docAnnotation.create({ data: { roundId: reviewedRound.id, authorId: sophie.id,
    quote: "the affection the grid showed us maybe four hours a day",
    body: "NEPA love as affection, not complaint — this is the line that makes the opening yours. Keep it exactly as it is.",
    createdAt: new Date(now0 - 4 * day + 60000) } });
  const protectNote = await db.docAnnotation.create({ data: { roundId: reviewedRound.id, authorId: sophie.id,
    quote: "it failed eleven times in the workshop before it worked twice on stage",
    body: "Best sentence in the draft. If word count gets tight anywhere, protect this one first.",
    createdAt: new Date(now0 - 4 * day + 120000) } });
  // Reply threads — the review reads as a conversation, not a verdict. The
  // student answers a note; the counselor continues the thread.
  await db.docNoteReply.create({ data: { annotationId: protectNote.id, authorId: amara.id,
    body: "Moved it to the opening of the Georgia Tech paragraph instead — it sets up the VIP sentence now. Thank you for naming it.",
    createdAt: new Date(now0 - 3 * day + 3600000) } });
  await db.docNoteReply.create({ data: { annotationId: protectNote.id, authorId: sophie.id,
    body: "Even better — check the flow when you send round 2 and I'll confirm it earns the new position.",
    createdAt: new Date(now0 - 3 * day + 7200000) } });
  await db.docAnnotation.create({ data: { roundId: reviewedRound.id, authorId: sophie.id,
    quote: "how do you engineer reliability into a grid that was never designed to be reliable",
    body: "Resolved in round 2 — the VIP sentence now answers this directly. Marking it addressed.",
    resolved: true, createdAt: new Date(now0 - 3 * day) } });
  await db.docReview.create({ data: {
    docId: essayDoc.id, studentId: amara.id, counselorId: sophie.id,
    requestNote: "Round 2 — I added the VIP sentence. Does the essay hold at 650 words now?",
    status: "requested", createdAt: new Date(now0 - 1 * day),
  } });
  const meiRound = await db.docReview.create({ data: {
    docId: meiLoi.id, studentId: mei.id, counselorId: sophie.id,
    requestNote: "Does the why-NOW paragraph read as an excuse or as a plan?",
    status: "requested", createdAt: new Date(now0 - 22 * 3600000),
  } });
  // A margin note pinned before the full review — it shows on Mei's round
  // immediately, so feedback arrives while the review is still in progress.
  await db.docAnnotation.create({ data: { roundId: meiRound.id, authorId: sophie.id,
    quote: "Our reconciliation job once failed at 2 a.m. because two timezones disagreed about when a day ends",
    body: "This is the why-NOW paragraph at its best — a concrete failure, then what you did about it. If the whole paragraph were this sentence, the answer would be obvious.",
    createdAt: new Date(now0 - 20 * 3600000) } });
  await db.notification.create({ data: { userId: sophie.id, kind: "review", title: "Chen Mei-Ling shared a draft for review", body: "“MSc CS letter of intent — ETH” — Does the why-NOW paragraph read as an excuse or as a plan? Find it on your desk.", ref: "roster" } });
  await db.notification.create({ data: { userId: sophie.id, kind: "review", title: "Amara Okafor shared a draft for review", body: "“Common App essay — draft 4” — Round 2, the VIP sentence went in. Find it on your desk.", ref: "roster" } });
  await db.notification.create({ data: { userId: amara.id, kind: "review", title: "Sophie Laurent reviewed “Common App essay — draft 4”", body: "Strengths, revisions and one honest sentence — open your vault to read it.", ref: "documents" } });

  // ——— Roommate finder: opt-in profiles for the admitted/applying cohort ———
  const mkRoommate = (userId: string, universityId: string, intake: string, budget: number, prefs: { sleep: string; cleanliness: number; guests: string; smoking: boolean; noise: string; study: string }, bio: string) =>
    db.roommateProfile.create({ data: { userId, universityId, intake, budget, ...prefs, bio } });
  await mkRoommate(amara.id, asu!.id, "Fall 2027", 650, { sleep: "late", cleanliness: 4, guests: "sometimes", smoking: false, noise: "moderate", study: "mixed" },
    "I run essay rooms at night, cook big Sunday pots, and will label the food shelves. Looking for someone who wants a quiet-ish flat, not a silent one.");
  await mkRoommate(olumide.id, asu!.id, "Fall 2027", 700, { sleep: "late", cleanliness: 3, guests: "often", smoking: false, noise: "moderate", study: "library" },
    "Gap year built me a 2 a.m. work rhythm. Happy to host small watch parties; library is for real work. Smoke-free, always.");
  await mkRoommate(yusuf.id, delft!.id, "Fall 2027", 550, { sleep: "early", cleanliness: 4, guests: "rarely", smoking: false, noise: "quiet", study: "in-room" },
    "Training mornings start at 6. Flat is for sleeping and problem sets — Delft wind will handle the rest.");
  await mkRoommate(hana.id, eth!.id, "Fall 2027", 900, { sleep: "early", cleanliness: 5, guests: "rarely", smoking: false, noise: "quiet", study: "mixed" },
    "Zürich budgets are brutal — sharing is survival. I keep a rota and I keep it. Pomodoro maximalist, as advertised.");
  await mkRoommate(priya.id, waterloo!.id, "Fall 2027", 750, { sleep: "flexible", cleanliness: 3, guests: "sometimes", smoking: false, noise: "moderate", study: "library" },
    "Looking for a co-op-cycle-compatible flatmate. I only ask that we both survive midterm weeks together.");
  await mkRoommate(lucia.id, bocconi!.id, "Fall 2027", 600, { sleep: "late", cleanliness: 3, guests: "sometimes", smoking: true, noise: "social", study: "library" },
    "Milan rent math forces honesty: my budget is real. I smoke on the balcony only, and Milanese aperitivo is non-negotiable.");

  // ——— R21 seed additions ————————————————————————————————————————————
  // Application fees: only figures the community has cross-checked against the
  // official admissions pages. feeVerifiedAt stays null (unverified) on purpose
  // — the UI renders the provenance line and the "verify before paying" note.
  const FEE_SEED: { slug: string; fee: number; waiver?: string }[] = [
    { slug: "mit", fee: 85, waiver: "Need-based application fee waivers available — request through the application portal." },
    { slug: "harvard", fee: 85, waiver: "No-fee applications for students with demonstrated financial need." },
    { slug: "stanford", fee: 90, waiver: "Fee waiver eligible for QuestBridge and need-based applicants." },
    { slug: "gt", fee: 85 },
    { slug: "asu", fee: 85, waiver: "International applicants can request a fee waiver with counselor endorsement." },
    { slug: "tu-delft", fee: 100 },
  ];
  for (const f of FEE_SEED) {
    const uni = await db.university.findUnique({ where: { slug: f.slug } }).catch(() => null);
    if (!uni) continue;
    await db.university.update({ where: { id: uni.id }, data: {
      applicationFeeUSD: f.fee,
      feeWaiverNote: f.waiver ?? "",
      feeSource: "Community-maintained — verify on the official admissions page before paying",
      feeVerifiedAt: null,
    }});
  }
  // Oxford/Cambridge apply through UCAS — fee lives at the UCAS level; leave
  // applicationFeeUSD null so the UI shows the honest "check official page".

  // Amara's exam timeline (drives the Planner "My exams" tab on a fresh seed).
  await db.user.update({ where: { id: amara.id }, data: {
    examTimeline: JSON.stringify([
      { exam: "IELTS", date: rel(45), note: "target 7.5 — cadence confirmed on ielts.org, date to book" },
      { exam: "SAT", date: rel(120), note: "second sitting — superscore attempt" },
    ]),
  }});

  // University reviews & Q&A (kind: review|question, university-scoped posts).
  const uniPost = (authorId: string, universityId: string, kind: string, content: string, opts?: { anonymous?: boolean; likes?: number; hue?: number }) =>
    db.post.create({ data: {
      authorId, universityId, kind, content,
      anonymous: opts?.anonymous ?? false,
      likeCount: opts?.likes ?? 0,
      hue: opts?.hue ?? 160,
    }});
  if (asu && fatima) {
    await uniPost(fatima.id, asu.id, "review",
      "Alumni note, class of '24: the scholarship office actually answers emails — I got a renewal-terms clarification in two days during finals week, which is more than most offices manage in a month. Barrett honors housing fills early; apply the moment it opens. The metro to campus is fine without a car.",
      { likes: 18, hue: 45 });
  }
  if (delft && kofi) {
    await uniPost(kofi.id, delft.id, "question",
      "Does the aerospace bachelor require a portfolio for non-EU applicants, or is the math test the only extra gate? The English page mentions both under different headings and I can't tell if the portfolio is mandatory.",
      { hue: 200 });
  }
  if (oxford) {
    await uniPost(olumide.id, oxford.id, "question",
      "How brutal is the MAT for someone from a non-British curriculum? I have four months — is past-paper drilling enough, or do I need the full groundwork of the recommended books?",
      { anonymous: true, hue: 160 });
  }
  if (waterloo && hana) {
    await uniPost(hana.id, waterloo.id, "review",
      "Co-op pacing is the real story here: terms alternate with work every 4 months, which is brilliant for funding and brutal for continuity — you change flats, cities and teams constantly. If you need long stretches with one research group, factor that in. AIF matters more than people say; write the EC section like an essay, not a form.",
      { likes: 11, hue: 320 });
  }

  // A living mentorship between Amara and Fatima (weekly cadence, 2 session notes).
  if (fatima) {
    await db.mentorship.create({ data: {
      studentId: amara.id, mentorId: fatima.id, status: "active",
      goal: "Sharpen the Common App essay voice and plan the scholarship addenda without burning out before deadlines.",
      cadence: "weekly",
      log: JSON.stringify([
        { date: new Date(now0 - 13 * day).toISOString(), notes: "Read draft 4 aloud together. Kept the generator scene; cut the paragraph listing awards. Homework: one concrete number per paragraph." },
        { date: new Date(now0 - 9 * day).toISOString(), notes: "Stamps addendum outline approved — lead with the Discord mentoring metrics, not the medal. Next session: mock the Georgia Tech 'why here' answer." },
        { date: new Date(now0 - 8 * day).toISOString(), notes: "Mentorship nudge demo: the weekly check-in banner appears when a cadence window passes without a note. Logging a session clears it." },
      ]),
      createdAt: new Date(now0 - 21 * day),
      respondedAt: new Date(now0 - 20 * day),
    }});
  }

  console.log("Seed complete ✓");
}

// ——— Self-provisioning hooks ————————————————————————————————————————————
// Fresh deployments (platform pushes, first boot of a volume) may start with
// an empty database. The demo doors are the product's front door, so the seed
// must be able to provision itself instead of leaving reviewers at a 404.

/**
 * Pure decision logic (unit-tested): whether this runtime should provision
 * the demo dataset. Seeds ONLY a genuinely empty database — a populated one
 * is operator territory and is never touched. UNIPATH_BOOT_SEED=false
 * disables the behaviour entirely (air-gapped / real-data deployments).
 */
export function decideSeedAction(
  userCount: number,
  bootSeedFlag: string | undefined,
  markerExists: boolean,
): "seed" | "skip-populated" | "skip-disabled" | "refuse-marked-empty" {
  if (bootSeedFlag === "false") return "skip-disabled";
  if (userCount !== 0) return "skip-populated";
  // A marker means this deployment was seeded before. An empty database
  // underneath an existing marker is NOT a fresh install — it is a data-loss
  // event. Never silently refill over that: surface it loudly instead.
  return markerExists ? "refuse-marked-empty" : "seed";
}

let seedPromise: Promise<void> | null = null;

/**
 * Idempotent, single-flight provisioning. Concurrent callers share one run;
 * a failed run resets the memo so a later request can retry.
 */
export function seededMarkerPath(): string {
  return path.join(process.cwd(), "db", ".unipath-seeded");
}

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      const markerExists = existsSync(seededMarkerPath());
      const action = decideSeedAction(await db.user.count(), process.env.UNIPATH_BOOT_SEED, markerExists);
      if (action === "refuse-marked-empty") {
        console.error(
          "[unipath] REFUSING to auto-seed: the database is empty but this deployment was seeded before " +
            "(db/.unipath-seeded exists). This pattern indicates DATA LOSS, not a fresh install — " +
            "investigate before doing anything. To deliberately re-provision demo data, delete the marker file.",
        );
        return;
      }
      if (action !== "seed") return;
      console.log("[unipath] empty database — provisioning demo dataset (first boot)");
      await runSeed();
      try {
        writeFileSync(seededMarkerPath(), new Date().toISOString() + "\n", { mode: 0o644 });
      } catch {
        // Marker is best-effort; seeding already succeeded.
      }
      console.log("[unipath] demo dataset provisioned");
    })().catch((e) => {
      seedPromise = null;
      throw e;
    });
  }
  return seedPromise;
}

// CLI entry: `bun prisma/seed.ts` (thin wrapper below re-exports this module).
const invokedDirectly = process.argv[1]?.replace(/\\/g, "/").endsWith("prisma/seed.ts");
if (invokedDirectly) {
  runSeed()
    .then(() => db.$disconnect())
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
