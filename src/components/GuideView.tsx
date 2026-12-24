import { useState } from 'react'
import { Search } from 'lucide-react'
import type { Profile } from '../lib/supabase'
import { APP_NAME } from '../lib/brand'
import { useMarketplaceSupport } from '../lib/marketplaces'

type Guide = { summary: string; steps: string[]; notes?: string[] }
type Role = Profile['role']

const START_TOPIC = 'Mulai dari sini'

// Written from what each screen actually does; update the matching entry when a screen changes.
function guideFor(menu: string, role: Role, marketplaces: boolean): Guide | null {
  const isMaster = role === 'MASTER'
  switch (menu) {
    case 'Ringkasan':
      return {
        summary: 'Gambaran cepat kondisi toko: omzet, stok yang perlu diisi, dan penjualan terbaru.',
        steps: [
          'Pilih periode Harian, Mingguan, atau Bulanan, lalu pilih lokasi bila ingin melihat satu lokasi saja.',
          'Baca kartu omzet dan grafik omzet per bulan untuk melihat tren penjualan.',
          'Periksa bagian Stok produk untuk barang yang hampir habis.',
          'Unduh CSV atau PDF bila butuh laporan operasional untuk periode yang sedang dipilih. Omzetnya ditulis per lokasi.',
        ],
        notes: ['Transaksi yang dibatalkan tidak dihitung dalam omzet.', 'Laporan operasional berisi penjualan, transfer, penerimaan barang, stok, dan pergerakan stok.'],
      }
    case 'Kasir':
      return {
        summary: 'Mencatat penjualan. Stok lokasi berkurang otomatis setelah transaksi tersimpan.',
        steps: [
          isMaster ? 'Pilih lokasi penjualan di kanan atas.' : 'Periksa lokasi di kanan atas. Akun Anda terkunci ke lokasi kerja Anda.',
          'Cari produk lewat kotak pencarian atau saring dengan kategori.',
          'Ketuk produk untuk memasukkannya ke keranjang. Ketuk lagi untuk menambah jumlah.',
          !marketplaces ? 'Pilih jenis penjualan: Ecer atau Grosir. Akun Master dan Gudang juga bisa memilih TikTok atau Shopee.' : 'Pilih jenis penjualan: Ecer, Grosir, Marketplace, atau Free sample. Untuk Marketplace dan Free sample, pilih juga marketplace-nya.',
          'Isi harga satuan setiap barang. Harga tidak disimpan di katalog, jadi selalu diisi saat transaksi.' + (marketplaces ? ' Free sample tidak perlu harga.' : ''),
          'Pilih metode pembayaran, lalu tekan "Bayar dan simpan".' + (marketplaces ? ' Untuk free sample, tekan "Simpan free sample".' : ''),
        ],
        notes: [
          ...(marketplaces ? [
            'Free sample untuk affiliate cukup diisi produk dan jumlahnya. Stok berkurang, tetapi tidak dihitung sebagai omzet atau transaksi.',
            'Pilihan Marketplace dan Free sample tersedia untuk akun Master dan Gudang. Daftar marketplace diatur di menu Pengaturan.',
          ] : []),
          'Produk yang stoknya habis di lokasi ini tidak bisa dipilih.',
          'Di HP, keranjang dibuka lewat tombol Keranjang di bagian bawah layar.',
        ],
      }
    case 'Produk':
      return {
        summary: 'Daftar barang yang dijual. Produk baru stoknya 0 sampai diisi lewat Stok Awal atau Pembelian.',
        steps: [
          'Pastikan kategori sudah dibuat di menu Kategori.',
          'Tekan tombol "Tambah produk" di pojok kanan bawah, lalu isi kategori, SKU, satuan, dan nama. Varian boleh dikosongkan.',
          'Tekan "Simpan produk".',
          'Ketuk kotak foto di daftar untuk menambah atau mengganti foto produk.',
          'Pilih "Ubah" untuk mengganti nama, kategori, atau varian.',
          'Pilih "Nonaktifkan" untuk menyembunyikan produk dari kasir. Riwayat penjualannya tetap tersimpan.',
        ],
        notes: ['SKU harus unik, berisi huruf, angka, titik, garis bawah, atau tanda hubung, maksimal 40 karakter.', 'SKU dan satuan tidak bisa diubah setelah produk dibuat.'],
      }
    case 'Kategori':
      return {
        summary: 'Pengelompokan produk. Kategori dipakai sebagai filter di Kasir, Stok, Stok Awal, dan laporan.',
        steps: [
          'Tekan tombol "Tambah kategori" di pojok kanan bawah, isi nama, lalu simpan.',
          'Pilih "Ubah nama" untuk mengganti nama. Semua produk di kategori itu ikut memakai nama baru.',
          'Pilih "Nonaktifkan" bila kategori tidak dipakai lagi.',
        ],
        notes: ['Nama kategori tidak boleh sama dengan kategori lain.', 'Kolom Produk aktif menunjukkan berapa produk aktif di setiap kategori.'],
      }
    case 'Stok':
      return {
        summary: 'Saldo stok setiap produk per lokasi.',
        steps: [
          'Pilih lokasi. Master bisa memilih "Semua lokasi".',
          'Cari produk atau saring dengan kategori.',
          'Kolom Status menunjukkan Habis, Stok menipis, atau Aman. Batas stok menipis diatur di menu Pengaturan.',
          'Pilih "Sesuaikan" bila saldo sistem berbeda dengan barang di rak. Isi jumlah fisik dan alasannya.',
          'Gunakan "Reset stok ke 0" hanya untuk mengosongkan satu lokasi. Ada konfirmasi sebelum dijalankan.',
        ],
        notes: ['Setiap adjustment dan reset tercatat di Audit Log.'],
      }
    case 'Stok Awal':
      return {
        summary: 'Mengisi jumlah stok pertama setiap produk di setiap lokasi, biasanya saat mulai memakai aplikasi.',
        steps: [
          'Pilih lokasi.',
          'Saring dengan kategori bila produknya banyak.',
          'Isi jumlah stok setiap produk, lalu simpan baris itu.',
          'Ulangi untuk lokasi lain.',
        ],
        notes: ['Stok awal hanya bisa diubah selama stok produk itu belum dipakai transaksi. Setelah itu, koreksi lewat Stok Opname.', 'Harga modal tidak dicatat.'],
      }
    case 'Stok Opname':
      return {
        summary: 'Menyamakan stok sistem dengan hasil hitung fisik.',
        steps: [
          'Pilih lokasi dan produk. Stok sistem saat ini akan tampil.',
          'Isi jumlah hasil hitung fisik.',
          'Tulis alasan, misalnya rusak, hilang, atau salah hitung.',
          'Simpan penyesuaian.',
        ],
        notes: ['Selisihnya tercatat di riwayat stok dan Audit Log atas nama akun Anda.'],
      }
    case 'Transfer':
      return {
        summary: 'Mengirim atau meminta stok antarlokasi, misalnya dari gudang ke toko.',
        steps: [
          'Pilih "Buat transfer". Isi lokasi asal dan tujuan, cari produk dengan mengetik nama atau SKU, lalu isi jumlah. Terbentuk draf transfer.',
          'Lokasi tujuan membuka tab Transfer masuk lalu menekan "Setujui". Sebelum disetujui, draf masih bisa diubah atau dihapus.',
          'Lokasi asal membuka tab Transfer keluar lalu menekan "Kirim barang". Stok lokasi asal berkurang saat ini.',
          'Setelah barang sampai, lokasi tujuan menekan "Terima barang". Stok lokasi tujuan bertambah.',
          'Lokasi tujuan menekan "Selesaikan" untuk menutup transfer.',
        ],
        notes: [
          'Butuh barang dari lokasi lain? Pilih "Minta barang", tentukan lokasi asal, lalu cari satu atau beberapa produk. Permintaan bisa dibatalkan selama belum dijawab.',
          'Menerima permintaan? Buka tab Transfer keluar lalu "Tinjau permintaan". Jumlahnya boleh dikurangi. Bila menolak, isi alasannya. Setelah disetujui, tekan "Kirim barang" seperti biasa.',
          'Hanya produk yang punya stok di lokasi asal yang bisa dipilih, dan jumlahnya tidak boleh melebihi stok itu.',
          'Gunakan pilihan Periode untuk melihat transfer hari ini, minggu ini, bulan ini, atau tanggal tertentu.',
        ],
      }
    case 'Pembelian':
      return {
        summary: 'Mencatat barang masuk dari pemasok beserta harga belinya. Stok lokasi tujuan bertambah setelah disimpan.',
        steps: [
          'Pilih lokasi yang menerima barang.',
          'Isi nama pemasok.',
          'Pilih kategori, produk, dan jumlah yang diterima.',
          'Isi harga beli per unit. Nominal pembelian terhitung otomatis dari jumlah dikali harga.',
          'Tekan "Simpan pembelian". Hasilnya langsung muncul di tabel Pembelian terakhir.',
        ],
        notes: ['Isi harga 0 bila barang diterima gratis dari pemasok.', 'Hanya Master dan Gudang yang bisa mencatat penerimaan barang.', 'Rekap per periode ada di menu Laporan Pembelian.'],
      }
    case 'Laporan Penjualan':
      return {
        summary: 'Penjualan per periode dan lokasi, lengkap dengan riwayat transaksi.',
        steps: [
          'Pilih periode: Harian, Mingguan, Bulanan, atau Custom tanggal.',
          'Pilih lokasi, atau "Semua lokasi".',
          'Baca kartu Omzet, Transaksi, dan Produk terlaris, lalu daftar transaksinya.',
          'Di Riwayat transaksi, cari nomor invoice untuk mengoreksi atau membatalkan transaksi. Stok ikut disesuaikan.',
          'Unduh PDF untuk dicetak atau dibagikan, atau CSV untuk diolah di Excel atau Google Sheets.',
        ],
        notes: [
          'PDF dan CSV berisi data yang sama: ringkasan, penjualan per lokasi, metode pembayaran, jenis penjualan, produk terlaris, dan daftar transaksi.',
          ...(marketplaces ? ['Free sample tidak dihitung sebagai omzet maupun transaksi, tetapi dicatat terpisah.'] : []),
          'CSV memakai pemisah titik koma, sesuai pengaturan Excel berbahasa Indonesia.',
        ],
      }
    case 'Laporan Pembelian':
      return {
        summary: 'Total belanja ke pemasok per periode, per pemasok, dan per produk.',
        steps: [
          'Pilih periode: Harian, Mingguan, Bulanan, atau Custom tanggal.',
          'Pilih lokasi, atau "Semua lokasi".',
          'Baca kartu Total pembelian, Penerimaan, dan Barang masuk.',
          'Lihat tabel Per pemasok untuk tahu ke mana belanja paling besar, lalu Daftar pembelian untuk rinciannya.',
          'Cari nama pemasok atau produk bila perlu, lalu unduh PDF atau CSV.',
        ],
        notes: ['Pembelian lama yang dicatat sebelum ada kolom harga tampil "Belum dicatat" dan tidak masuk total.'],
      }
    case 'Laporan':
      return {
        summary: 'Penjualan dan stok untuk lokasi Anda.',
        steps: [
          'Pilih tab Penjualan atau Stok.',
          'Untuk penjualan, pilih periode: Harian, Mingguan, Bulanan, atau Custom tanggal.',
          'Untuk stok, pilih lokasi dan kategori yang ingin dilihat.',
          'Unduh PDF atau CSV laporan penjualan bila diperlukan.',
        ],
        notes: ['Data yang tampil dibatasi sesuai lokasi dan peran akun Anda.'],
      }
    case 'Laporan Transfer':
      return {
        summary: 'Seluruh riwayat transfer, termasuk yang sudah selesai.',
        steps: [
          'Cari transfer dengan ID, catatan, atau nama produk, lalu gunakan filter bila perlu.',
          'Periksa jumlah kirim dan jumlah terima setiap produk.',
          'Bila transfer yang sudah selesai ternyata salah, pilih "Edit", perbaiki produk atau jumlahnya, lalu tulis alasan koreksi.',
        ],
        notes: ['Koreksi transfer selesai ikut menyesuaikan stok lokasi asal dan tujuan, dan alasannya tercatat.'],
      }
    case 'Audit Log':
      return {
        summary: 'Jejak aktivitas penting bulan berjalan: siapa melakukan apa, kapan, dan di lokasi mana.',
        steps: ['Buka menu ini saat ada selisih stok atau perubahan yang perlu ditelusuri.', 'Baca deskripsi dan waktu setiap aktivitas.'],
        notes: ['Riwayat bulan sebelumnya tetap tersimpan di database.'],
      }
    case 'Lokasi':
      return {
        summary: 'Nama toko dan gudang yang dipakai di seluruh aplikasi dan laporan.',
        steps: ['Pilih "Ubah nama" pada lokasi yang ingin diganti.', 'Isi nama baru, lalu pilih "Simpan nama".'],
        notes: [`Penambahan lokasi baru dilakukan oleh admin ${APP_NAME} karena memengaruhi tagihan langganan.`],
      }
    case 'Pelanggan':
      return {
        summary: 'Data pelanggan tetap dan pelanggan grosir.',
        steps: ['Isi nama lengkap, segmen, telepon, email, dan alamat pelanggan, lalu simpan.', 'Perbarui data atau status pelanggan bila ada perubahan.'],
        notes: ['Hanya Master dan Gudang yang bisa mengubah data pelanggan.'],
      }
    case 'Akses tim':
      return {
        summary: 'Akun untuk anggota tim beserta peran dan lokasi kerjanya.',
        steps: !marketplaces ? ['Ubah peran, lokasi, atau status akun di daftar tim bila ada perubahan.'] : [
          'Isi nama dan email anggota di Tambah anggota.',
          'Pilih peran: Kasir toko, Gudang, Live, atau Pemilik. Kasir toko dan Gudang perlu lokasi kerja.',
          'Buat akun, lalu salin email dan kata sandi yang tampil. Data ini hanya ditampilkan sekali.',
          'Ubah peran, lokasi, atau status akun di daftar tim bila ada perubahan.',
        ],
        notes: ['Nonaktifkan akun anggota yang sudah tidak bekerja agar tidak bisa masuk lagi.'],
      }
    case 'Pengaturan':
      return {
        summary: marketplaces ? 'Pengaturan dasar toko dan daftar marketplace.' : 'Pengaturan dasar toko.',
        steps: [
          'Atur batas stok menipis, satuan bawaan, dan alamat toko, lalu simpan.',
          ...(marketplaces ? ['Di bagian Marketplace, tambah marketplace baru (misalnya Tokopedia), ubah namanya, atau nonaktifkan yang tidak dipakai.'] : []),
        ],
      }
    default:
      return null
  }
}

function startGuide(role: Role, menus: string[], marketplaces: boolean): Guide & { links: string[] } {
  if (role === 'MASTER') {
    const order = ['Kategori', 'Produk', 'Stok Awal', 'Akses tim', 'Kasir', 'Laporan Penjualan']
    return {
      summary: 'Urutan yang disarankan saat toko baru mulai memakai aplikasi.',
      steps: [
        'Buat kategori produk, misalnya Mukena, Sarung, dan Sajadah.',
        'Masukkan produk beserta SKU dan satuannya.',
        'Isi stok awal setiap produk di setiap lokasi.',
        marketplaces ? 'Buat akun untuk kasir dan staf gudang.' : 'Atur peran dan lokasi kerja setiap akun di Akses tim.',
        'Mulai mencatat penjualan di Kasir.',
        'Pantau hasilnya di Laporan Penjualan.',
      ],
      notes: ['Setelah itu, gunakan Transfer untuk memindahkan stok antarlokasi dan Stok Opname saat menghitung stok fisik.'],
      links: order.filter((menu) => menus.includes(menu)),
    }
  }
  if (role === 'OWNER') {
    return {
      summary: 'Akun Pemilik dipakai untuk memantau penjualan dan stok tanpa mengubah data.',
      steps: ['Buka Laporan untuk melihat penjualan per periode.', 'Pilih tab Stok untuk melihat saldo setiap lokasi.', 'Unduh PDF atau CSV bila butuh salinan laporan.'],
      links: menus.filter((menu) => menu === 'Laporan'),
    }
  }
  return {
    summary: 'Akun Anda terhubung ke satu lokasi kerja. Semua transaksi dan transfer tercatat atas nama lokasi itu.',
    steps: ['Catat setiap penjualan di Kasir.', 'Setujui, kirim, atau terima barang di Transfer.', 'Lihat penjualan dan stok lokasi Anda di Laporan.'],
    notes: ['Bila ada menu yang tidak tampil, peran akun Anda memang tidak memiliki akses ke menu itu. Hubungi Master toko.'],
    links: ['Kasir', 'Transfer', 'Laporan'].filter((menu) => menus.includes(menu)),
  }
}

export function GuideView({ role, menus, onOpenMenu }: { role: Role; menus: string[]; onOpenMenu: (menu: string) => void }) {
  const marketplaces = useMarketplaceSupport() ?? false
  const topics = [START_TOPIC, ...menus.filter((menu) => menu !== 'Panduan' && guideFor(menu, role, marketplaces))]
  const [selected, setSelected] = useState(START_TOPIC)
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const visibleTopics = normalizedQuery
    ? topics.filter((topic) => {
      const guide = topic === START_TOPIC ? startGuide(role, menus, marketplaces) : guideFor(topic, role, marketplaces)
      return `${topic} ${guide?.summary ?? ''} ${guide?.steps.join(' ') ?? ''} ${guide?.notes?.join(' ') ?? ''}`.toLowerCase().includes(normalizedQuery)
    })
    : topics
  const current = topics.includes(selected) ? selected : START_TOPIC
  const start = current === START_TOPIC ? startGuide(role, menus, marketplaces) : null
  const guide = start ?? guideFor(current, role, marketplaces)

  return <section className="module-page guide-page">
    <div className="module-heading"><div><h1>Panduan</h1><p className="subtitle">Cara memakai setiap menu yang tersedia untuk akun Anda.</p></div></div>
    <div className="guide-layout">
      <nav className="panel guide-topics" aria-label="Topik panduan">
        <label className="filter-search guide-search"><Search size={16} aria-hidden="true" /><span className="visually-hidden">Cari panduan</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari, misalnya: stok habis" /></label>
        <ul>{visibleTopics.map((topic) => <li key={topic}><button type="button" className={`guide-topic ${current === topic ? 'active' : ''}`} aria-current={current === topic ? 'true' : undefined} onClick={() => setSelected(topic)}>{topic}</button></li>)}</ul>
        {!visibleTopics.length && <p className="field-hint guide-empty">Tidak ada panduan yang cocok dengan "{query.trim()}". Coba kata lain, misalnya "transfer" atau "harga".</p>}
      </nav>
      {guide && <article className="panel guide-article" aria-labelledby="guide-title">
        <h2 id="guide-title">{current}</h2>
        <p className="guide-summary">{guide.summary}</p>
        <h3>Langkah</h3>
        <ol className="guide-steps">{guide.steps.map((step, index) => <li key={step}><span className="guide-step-number" aria-hidden="true">{index + 1}</span><span>{step}</span></li>)}</ol>
        {guide.notes && guide.notes.length > 0 && <><h3>Perlu diperhatikan</h3><ul className="guide-notes">{guide.notes.map((note) => <li key={note}>{note}</li>)}</ul></>}
        <div className="guide-actions">
          {start ? start.links.map((menu) => <button key={menu} type="button" className="text-button" onClick={() => onOpenMenu(menu)}>Buka {menu}</button>) : <button type="button" className="button button-primary" onClick={() => onOpenMenu(current)}>Buka menu {current}</button>}
        </div>
      </article>}
    </div>
  </section>
}
