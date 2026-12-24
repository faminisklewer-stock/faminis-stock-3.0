// Error codes raised by request_transfer, answer_transfer_request and cancel_transfer_request.
const REQUEST_ERRORS: Record<string, string> = {
  PERMISSION_DENIED: 'Akun Anda tidak bisa melakukan ini untuk lokasi tersebut.',
  INVALID_LOCATION: 'Lokasi tidak aktif. Pilih lokasi lain.',
  INVALID_QUANTITY: 'Periksa lagi jumlah setiap produk.',
  PRODUCT_NOT_ACTIVE: 'Ada produk yang sudah tidak aktif. Hapus dari daftar lalu coba lagi.',
  REQUEST_ALREADY_ANSWERED: 'Permintaan ini sudah dijawab atau dibatalkan. Muat ulang halaman untuk melihat status terbarunya.',
  INSUFFICIENT_STOCK: 'Stok lokasi asal tidak cukup. Kurangi jumlah yang disetujui.',
  NOTHING_APPROVED: 'Semua jumlah masih 0. Isi minimal satu produk, atau tolak permintaannya.',
  REJECTION_REASON_REQUIRED: 'Isi alasan penolakan supaya peminta tahu.',
}

export function requestErrorText(message: string) {
  const code = Object.keys(REQUEST_ERRORS).find((key) => message.includes(key))
  return code ? REQUEST_ERRORS[code] : 'Permintaan gagal diproses. Periksa koneksi internet lalu coba lagi.'
}
