// ICU messages: https://formatjs.github.io/docs/core-concepts/icu-syntax

export const locales = ['en', 'de', 'ja', 'ar'] as const

export type Locale = (typeof locales)[number]

export const messages = {
  en: {
    greeting: 'Hello, {name}!',
    files:
      '{count, plural, =0 {No files} one {# file} other {# files}} in the folder',
    place:
      'You came {place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}',
    reply:
      '{gender, select, female {She replied} male {He replied} other {They replied}}',
    invite:
      '{host} invites {guests, plural, offset:1 =0 {nobody} =1 {{guest}} one {{guest} and one other} other {{guest} and # others}}',
    total: 'Total: {price, number, ::currency/EUR}, due {due, date, long}',
    terms: 'Read the <b>terms</b> before you <warn>delete</warn> anything.',
  },
  de: {
    greeting: 'Hallo, {name}!',
    files:
      '{count, plural, =0 {Keine Dateien} one {# Datei} other {# Dateien}} im Ordner',
    place: 'Du bist {place, selectordinal, other {#.}} geworden',
    reply:
      '{gender, select, female {Sie hat geantwortet} male {Er hat geantwortet} other {Es kam eine Antwort}}',
    invite:
      '{host} lädt {guests, plural, offset:1 =0 {niemanden} =1 {{guest}} one {{guest} und eine weitere Person} other {{guest} und # weitere}} ein',
    total:
      'Summe: {price, number, ::currency/EUR}, fällig am {due, date, long}',
    terms: 'Lies die <b>Bedingungen</b>, bevor du etwas <warn>löschst</warn>.',
  },
  ja: {
    greeting: 'こんにちは、{name}さん！',
    files:
      '{count, plural, =0 {フォルダにファイルはありません} other {フォルダに#件のファイル}}',
    place: 'あなたは{place, selectordinal, other {#}}位です',
    reply:
      '{gender, select, female {彼女が返信しました} male {彼が返信しました} other {返信がありました}}',
    invite:
      '{host}さんは{guests, plural, offset:1 =0 {誰も招待していません} =1 {{guest}さんを招待しました} other {{guest}さんほか#人を招待しました}}',
    total: '合計: {price, number, ::currency/EUR}、期限は{due, date, long}',
    terms: '何かを<warn>削除</warn>する前に<b>利用規約</b>をお読みください。',
  },
  // Arabic has all six of the plural categories.
  ar: {
    greeting: 'مرحبًا، {name}!',
    files:
      '{count, plural, zero {لا ملفات} one {ملف واحد} two {ملفان} few {# ملفات} many {# ملفًا} other {# ملف}} في المجلد',
    place: 'ترتيبك {place, selectordinal, other {#}}',
    reply: '{gender, select, female {ردّت} male {ردّ} other {وصل رد}}',
    invite:
      '{host} يدعو {guests, plural, offset:1 =0 {لا أحد} =1 {{guest}} other {{guest} و# آخرين}}',
    total:
      'الإجمالي: {price, number, ::currency/EUR}، يستحق في {due, date, long}',
    terms: 'اقرأ <b>الشروط</b> قبل أن <warn>تحذف</warn> أي شيء.',
  },
} satisfies Record<Locale, Record<string, string>>
