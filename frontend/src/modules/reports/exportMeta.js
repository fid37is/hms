import { ShieldCheck, CalendarCheck, Users, Banknote, Wallet } from 'lucide-react';

// The reports that can be opened on screen and exported (PDF / CSV).
export const EXPORT_META = {
  immigration: { icon: ShieldCheck, tag: 'Compliance', dated: true, title: 'Immigration / BSS Lodging Form',
    text: 'Guests who arrived in the period, laid out like the paper Immigration/BSS register.',
    hint: 'Occupation and visa type come from each guest profile. Passport No. shows when the guest\'s ID type is Passport.' },
  guests: { icon: Users, tag: 'Compliance', dated: true, title: 'Guest Register',
    text: 'Every guest who arrived in the period, with contact details, ID and number of stays.' },
  reservations: { icon: CalendarCheck, tag: 'Operations', dated: true, status: true, title: 'Reservations',
    text: 'Bookings with dates, status, amount, paid and balance.' },
  payments: { icon: Banknote, tag: 'Finance', dated: true, title: 'Revenue & Payments Statement',
    text: 'Payments received, revenue billed by department and receipts by method. For banks, tax and auditors.' },
  outstanding: { icon: Wallet, tag: 'Finance', dated: false, title: 'Outstanding Balances',
    text: 'Every account that still owes money, as at today.' },
};
export const EXPORT_ORDER = ['immigration', 'guests', 'reservations', 'payments', 'outstanding'];