import { Alert, Linking } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { Directory, File, Paths } from 'expo-file-system'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'

// What goes to the office is copied to a folder of its own, with the name the office will see, and leaves the phone
// as soon as it is sent or given up
export interface Picked { uri: string; name: string; size: number }
export type Source = 'camera' | 'gallery' | 'file'
// Its message is for the person
export class PickError extends Error {}

// Same limit as the API
const MAX_BYTES = 20 * 1024 * 1024
// Enough to read a document photographed in whole. The height is free: a long screenshot would become unreadable
const MAX_WIDTH = 2400
const MAX_NAME = 120
// Written again as JPEG
const TO_JPEG = /\.(heic|heif|webp)$/i
const PHOTO = /\.(jpe?g|png)$/i
// Same as the API, which has the last word: asked here so that nobody waits for 20 MB to be refused
const ACCEPTED = /\.(pdf|jpe?g|png|gif|docx?|xlsx?|txt|csv|xml|ofx|zip)$/i
// Android does not always give the name with the extension, which is what the API goes by
const EXTENSION: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }

let count = 0

function erase(uri: string): void {
  try { new File(uri).delete() } catch { /* already gone */ }
}
export const discard = (file: Picked) => erase(file.uri)
// Left by an app closed halfway
export function clearSending(): void {
  // The others are of the camera, of the pickers and of the upload of the iPhone
  for (const name of ['sending', 'ImagePicker', 'DocumentPicker', 'ImageManipulator', 'uploads']) {
    try {
      const left = new Directory(Paths.cache, name)
      if (left.exists) left.delete()
    } catch { /* the phone cleans its cache too */ }
  }
}

async function keep(uri: string, name: string): Promise<Picked> {
  // One folder each: two files may have the same name
  const place = new Directory(Paths.cache, 'sending', `${Date.now()}-${++count}`)
  place.create({ intermediates: true, idempotent: true })
  const file = new File(place, name)
  try {
    await new File(uri).move(file)
  } catch (error) {
    erase(uri)
    throw error
  }
  const { size } = new File(file.uri)
  if (size > MAX_BYTES) {
    erase(file.uri)
    throw new PickError('O arquivo passa do limite de 20 MB.')
  }
  return { uri: file.uri, name, size }
}

// Written again, a photo no longer says where it was taken. And the iPhone photographs in HEIC, which the API does not take
async function rewrite(uri: string, format = SaveFormat.JPEG): Promise<string> {
  const context = ImageManipulator.manipulate(uri, { maxWidth: MAX_WIDTH })
  try {
    const image = await context.renderAsync()
    try {
      return (await image.saveAsync({ format, compress: 0.8 })).uri
    } finally {
      image.release()
    }
  } finally {
    context.release()
    erase(uri)
  }
}

const two = (n: number) => String(n).padStart(2, '0')
function photoName(now = new Date()): string {
  return `Foto ${two(now.getDate())}-${two(now.getMonth() + 1)}-${now.getFullYear()} ${two(now.getHours())}h${two(now.getMinutes())}.jpg`
}
// Nothing that would end the name halfway on the way to the server
function cleanName(name: string, mimeType: string | undefined): string {
  const clean = name.normalize('NFC').replace(/[/\\"\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '_').trim() || 'arquivo'
  const given = /\.[a-z0-9]{2,5}$/i.exec(clean)?.[0]
  const extension = given ?? (mimeType && EXTENSION[mimeType] ? `.${EXTENSION[mimeType]}` : '')
  return (given ? clean.slice(0, -given.length) : clean).slice(0, MAX_NAME - extension.length) + extension
}

async function mayPhotograph(): Promise<boolean> {
  const { granted, canAskAgain } = await ImagePicker.requestCameraPermissionsAsync()
  if (!granted && !canAskAgain) {
    Alert.alert('A câmera está bloqueada', 'Libere a câmera para o Tramita nos ajustes do celular.', [
      { text: 'Agora não', style: 'cancel' },
      { text: 'Abrir ajustes', onPress: () => { Linking.openSettings().catch(() => undefined) } },
    ])
  }
  return granted
}

// null: gave up
export async function pick(source: Source): Promise<Picked | null> {
  try {
    if (source === 'file') {
      const asset = (await DocumentPicker.getDocumentAsync()).assets?.[0]
      if (!asset) return null
      const name = cleanName(asset.name, asset.mimeType)
      const toJpeg = TO_JPEG.test(name) || /^image\/(hei[cf]|webp)$/i.test(asset.mimeType ?? '')
      if (toJpeg) return await keep(await rewrite(asset.uri), `${name.replace(TO_JPEG, '').replace(PHOTO, '')}.jpg`)
      if (!ACCEPTED.test(name)) {
        erase(asset.uri)
        throw new PickError('Tipo de arquivo não permitido. Envie PDF, imagem, planilha, documento, texto, CSV, XML, OFX ou ZIP.')
      }
      return await keep(PHOTO.test(name) ? await rewrite(asset.uri, /png$/i.test(name) ? SaveFormat.PNG : SaveFormat.JPEG) : asset.uri, name)
    }
    if (source === 'camera' && !(await mayPhotograph())) return null
    const { assets } = await (source === 'camera' ? ImagePicker.launchCameraAsync({ mediaTypes: 'images' }) : ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images' }))
    const photo = assets?.[0]
    return photo ? await keep(await rewrite(photo.uri), photoName()) : null
  } catch (error) {
    if (error instanceof PickError) throw error
    throw new PickError(source === 'camera' ? 'Não foi possível usar a câmera. Tente de novo.' : 'Não foi possível ler esse arquivo. Tente de novo ou escolha outro.')
  }
}
