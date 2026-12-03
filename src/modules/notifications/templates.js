/**
 * Message templates (English + Hindi). Templates deliberately carry NO student, employee or financial detail:
 * they say that something is available and point to the app. Variables are limited to non-sensitive labels.
 */
export const TEMPLATES = {
  announcement: { en: { subject: '{{title}}', body: '{{preview}}' }, hi: { subject: '{{title}}', body: '{{preview}}' } },
  homework_published: {
    en: { subject: 'New homework: {{subject}}', body: 'New homework has been posted. Open the app to view it.' },
    hi: { subject: 'नया गृहकार्य: {{subject}}', body: 'एक नया गृहकार्य जोड़ा गया है। देखने के लिए ऐप खोलें।' },
  },
  homework_graded: {
    en: { subject: 'Homework feedback available', body: 'Your teacher has added feedback. Open the app to view it.' },
    hi: { subject: 'गृहकार्य पर प्रतिक्रिया उपलब्ध', body: 'शिक्षक ने प्रतिक्रिया जोड़ी है। देखने के लिए ऐप खोलें।' },
  },
  results_published: {
    en: { subject: 'Results published', body: 'Examination results have been published. Open the app to view them.' },
    hi: { subject: 'परिणाम जारी', body: 'परीक्षा परिणाम जारी कर दिए गए हैं। देखने के लिए ऐप खोलें।' },
  },
  fee_invoice_issued: {
    en: { subject: 'New fee invoice', body: 'A new fee invoice has been issued. Open the app to view and pay.' },
    hi: { subject: 'नया शुल्क बिल', body: 'एक नया शुल्क बिल जारी किया गया है। देखने और भुगतान करने के लिए ऐप खोलें।' },
  },
  task_assigned: {
    en: { subject: 'New assignment', body: 'You have a new duty or task. Open the app to view it.' },
    hi: { subject: 'नया कार्य', body: 'आपको एक नई ड्यूटी या कार्य सौंपा गया है। देखने के लिए ऐप खोलें।' },
  },
  task_escalated: {
    en: { subject: 'Task needs attention', body: 'A high-priority task is overdue. Open the app to review it.' },
    hi: { subject: 'कार्य पर ध्यान आवश्यक', body: 'एक उच्च प्राथमिकता वाला कार्य समय-सीमा से आगे बढ़ गया है। देखने के लिए ऐप खोलें।' },
  },
  leave_decision: {
    en: { subject: 'Leave request updated', body: 'Your leave request has been reviewed. Open the app to view the decision.' },
    hi: { subject: 'अवकाश अनुरोध अपडेट', body: 'आपके अवकाश अनुरोध की समीक्षा हो गई है। निर्णय देखने के लिए ऐप खोलें।' },
  },
  child_boarded: {
    en: { subject: 'Bus update', body: 'There is a new bus update for your child. Open the app to view it.' },
    hi: { subject: 'बस अपडेट', body: 'आपके बच्चे के लिए बस की नई जानकारी है। देखने के लिए ऐप खोलें।' },
  },
  child_dropped: {
    en: { subject: 'Bus update', body: 'There is a new bus update for your child. Open the app to view it.' },
    hi: { subject: 'बस अपडेट', body: 'आपके बच्चे के लिए बस की नई जानकारी है। देखने के लिए ऐप खोलें।' },
  },
  child_not_handed_over: {
    en: { subject: 'Urgent: bus update', body: 'Please check the app now for an urgent update about your child\'s bus journey.' },
    hi: { subject: 'अत्यावश्यक: बस अपडेट', body: 'कृपया अपने बच्चे की बस यात्रा के बारे में अत्यावश्यक जानकारी के लिए अभी ऐप देखें।' },
  },
  transport_alert: {
    en: { subject: 'Transport alert', body: 'A transport safety event needs attention. Open the app now.' },
    hi: { subject: 'परिवहन अलर्ट', body: 'परिवहन सुरक्षा से जुड़ी एक घटना पर ध्यान आवश्यक है। अभी ऐप खोलें।' },
  },
  visitor_arrived: {
    en: { subject: 'Visitor at the gate', body: 'A visitor has arrived to meet you. Open the app for details.' },
    hi: { subject: 'गेट पर आगंतुक', body: 'कोई आगंतुक आपसे मिलने आया है। विवरण के लिए ऐप खोलें।' },
  },
  security_alert: {
    en: { subject: 'Security alert', body: 'A security matter needs attention. Open the app now.' },
    hi: { subject: 'सुरक्षा अलर्ट', body: 'एक सुरक्षा मामले पर ध्यान आवश्यक है। अभी ऐप खोलें।' },
  },
  child_picked_up: {
    en: { subject: 'Pickup update', body: 'There is a new pickup update for your child. Open the app to view it.' },
    hi: { subject: 'पिकअप अपडेट', body: 'आपके बच्चे के लिए पिकअप की नई जानकारी है। देखने के लिए ऐप खोलें।' },
  },
  facility_alert: {
    en: { subject: 'Facilities alert', body: 'An urgent facilities request needs attention. Open the app now.' },
    hi: { subject: 'सुविधा अलर्ट', body: 'एक अत्यावश्यक सुविधा अनुरोध पर ध्यान आवश्यक है। अभी ऐप खोलें।' },
  },
  library_overdue: {
    en: { subject: 'Library reminder', body: 'A library book is overdue. Open the app for details.' },
    hi: { subject: 'पुस्तकालय अनुस्मारक', body: 'पुस्तकालय की एक पुस्तक की वापसी की तिथि निकल गई है। विवरण के लिए ऐप खोलें।' },
  },
  training_expiring: {
    en: { subject: 'Training certificate expiring', body: 'One of your training certificates is expiring soon. Open the app for details.' },
    hi: { subject: 'प्रशिक्षण प्रमाणपत्र की अवधि समाप्त होने वाली है', body: 'आपका एक प्रशिक्षण प्रमाणपत्र जल्द समाप्त होने वाला है। विवरण के लिए ऐप खोलें।' },
  },
  confidential_matter: {
    en: { subject: 'Confidential matter', body: 'A confidential matter needs your attention. Open the app.' },
    hi: { subject: 'गोपनीय मामला', body: 'एक गोपनीय मामले पर आपका ध्यान आवश्यक है। ऐप खोलें।' },
  },
  payment_received: {
    en: { subject: 'Payment received', body: 'We have received your payment. A receipt is available in the app.' },
    hi: { subject: 'भुगतान प्राप्त हुआ', body: 'आपका भुगतान प्राप्त हो गया है। रसीद ऐप में उपलब्ध है।' },
  },
  ptm_published: {
    en: { subject: 'Parent-teacher meeting: {{title}}', body: 'Slots are open for booking. Open the app to choose a time.' },
    hi: { subject: 'अभिभावक-शिक्षक बैठक: {{title}}', body: 'बुकिंग के लिए समय उपलब्ध हैं। समय चुनने के लिए ऐप खोलें।' },
  },
  ptm_booked: {
    en: { subject: 'Meeting booked: {{title}}', body: 'A parent-teacher meeting has been booked. Open the app for the time and details.' },
    hi: { subject: 'बैठक बुक हुई: {{title}}', body: 'अभिभावक-शिक्षक बैठक बुक हो गई है। समय और विवरण के लिए ऐप खोलें।' },
  },
  ptm_cancelled: {
    en: { subject: 'Meeting cancelled: {{title}}', body: 'A parent-teacher meeting has been cancelled. Open the app for details.' },
    hi: { subject: 'बैठक रद्द: {{title}}', body: 'अभिभावक-शिक्षक बैठक रद्द कर दी गई है। विवरण के लिए ऐप खोलें।' },
  },
  ptm_outcome: {
    en: { subject: 'Meeting notes available', body: 'The teacher has added notes from your meeting. Open the app to read them.' },
    hi: { subject: 'बैठक के नोट्स उपलब्ध', body: 'शिक्षक ने आपकी बैठक के नोट्स जोड़े हैं। पढ़ने के लिए ऐप खोलें।' },
  },
};

const clean = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200);
/** Replaces {{var}} with the supplied (sanitised) value; unknown variables become empty. Falls back to English. */
export function renderTemplate(key, lang, vars = {}) {
  const t = TEMPLATES[key]; if (!t) throw new Error(`Unknown notification template: ${key}`);
  const tpl = t[lang] ?? t.en;
  const fill = (s) => s.replace(/\{\{(\w+)\}\}/g, (_, name) => clean(vars[name]));
  return { subject: fill(tpl.subject), body: fill(tpl.body) };
}

/** Retry schedule for failed deliveries: 1m, 5m, 30m, 2h, 6h, then dead-letter. */
export const BACKOFF_MINUTES = [1, 5, 30, 120, 360];
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;
export const nextAttemptAfter = (attemptsMade, now = new Date()) => (attemptsMade >= MAX_ATTEMPTS ? null : new Date(now.getTime() + BACKOFF_MINUTES[attemptsMade - 1] * 60000));
