/* =========================================================
   STATIC GOOGLE SHEETS DATA SERVICE
   Seluruh data dibaca langsung dari endpoint Google
   Visualization (gviz) milik spreadsheet publik.
   ========================================================= */
const GakuseiDataService = (() => {
  const CONFIG = {
    CACHE_TTL_MS: 30000,
    TIME_ZONE: 'Asia/Pontianak',

    MASTER_SPREADSHEET_ID: '1pubsttW1izchGCBHWVwFZwogUFmVHAjUe2kURHJGNU0',
    MASTER_SHEET: 'PENDATAAN GAKUSEI',
    GRADUATED_SHEET: 'GRADUATED',
    LEAVE_SHEET: 'CUTI',
    /* written by Foto_dan_Teks.gs; both may be missing */
    OWN_PHOTO_SHEET: 'FOTO SISWA',
    SITE_TEXT_SHEET: 'SITE TEXT',
    JOB_SHEET: 'PEKERJAAN GAKUSEI & CITIZEN',

    /* MASTER DATA: column C = ID, column H = BALANCE */
    FINANCE_SPREADSHEET_ID: '1B2JX2vPdMMxY8v-ZEkfnSxETpCc5A431qyi15CwLjbg',
    FINANCE_SHEET: 'MASTER DATA',

    JMC_RESIDENT_SPREADSHEET_ID: '1EY8gM_rltXstmQtQzEMu9k1Tr3pH6kmzBKQVhfO6w4U',
    JMC_RESIDENT_SHEET: 'MASTER DATA',

    POINT_SPREADSHEET_ID: '10rtaoj1zwRTmFiNiEVnxOQ1Uswrqqj6jhMN0Hpq9Lqg',
    POINT_RECAP_SHEET: 'REKAP POIN',
    POINT_LOG_SHEET: 'LOG POINT',


    ACADEMIC_SPREADSHEET_ID: '1oMojS3CofQr4q9Wm9tByRB3xflpJuhsXeDaHJ1QyIC8',

    /*
     * ACHIEVEMENTS memakai timeline semester yang sama dengan Academic Record.
     * Setiap tab semester berformat "N A.R." dan memakai:
     * A = Gakusei ID, C = Achievement, D = Title.
     */
    ACHIEVEMENT_SPREADSHEET_ID: '1rUCWodFaoY-V8kdBwznZaVQ295TOVUT9Na9UGBqS6UM',
    ACHIEVEMENT_READ_CONCURRENCY: 2,

    /*
     * CONTRIBUTIONS is used only in the Academic Records book.
     * A = Gakusei ID, C = Office/Event, D = Contribution, E = Semester.
     */
    CONTRIBUTION_SPREADSHEET_ID: '1uOyng0C-gRZ4sFeGnH4nhhslb5Xb4oa8RJZjnLCObCU',
    CONTRIBUTION_SHEET: 'CONTRIBUTIONS',

    /*
     * GViz tidak menyediakan daftar nama tab. Karena nama semester memakai
     * nomor + format A.R., website memeriksa nomor secara berurutan dan hanya
     * menerima respons yang benar-benar memiliki struktur Academic Record.
     * Saat semester baru dibuat, nomor berikutnya akan ditemukan otomatis.
     */
    ACADEMIC_SHEET_NAMES: [],
    ACADEMIC_PROBE_START: 1,
    ACADEMIC_PROBE_MAX: 999,

    /*
     * Semester 1-20 sudah merupakan timeline A.R. yang diketahui ada
     * (dikonfirmasi langsung dari daftar tab spreadsheet: 1 A.R. s/d 20 A.R.).
     * Baseline ini membuat semester terbaru (termasuk 20 A.R.) selalu masuk
     * tahap pembacaan data, walaupun request discovery GViz gagal sesaat atau
     * template semester terbaru belum lolos fingerprint/header probe.
     *
     * V175: angka ini TIDAK perlu dinaikkan lagi. Tab setelah 20 A.R. dicari
     * terus sampai benar-benar habis (lihat discoverAcademicSheets), jadi
     * cukup buat tab "27 A.R.", "28 A.R.", dan seterusnya di spreadsheet.
     */
    ACADEMIC_KNOWN_LATEST_SEMESTER: 20,
    ACADEMIC_TAIL_MISS_LIMIT: 2,
    ACADEMIC_PROBE_RANGE: 'A1:AJ220',
    ACADEMIC_SCAN_CONCURRENCY: 2,
    ACADEMIC_READ_CONCURRENCY: 2,
    ACADEMIC_DISCOVERY_REFRESH_MS: 60000,
    ACADEMIC_DISCOVERY_STORAGE_TTL_MS: 21600000,

    GENERATION_BASE_YEAR: 2024,
    HEADER_LOGO_ID: '1cdbjaAkcEI3KodOgpCNbtEL-K5VQm7pK',
    HEADMASTER_STAMP_ID: '15hyCi6QvnTsRemJiwtQgtajfmPZPYmG-',
    STUDENT_AFFAIRS_STAMP_ID: '1GSe_tfPQzd1ph4XfXRY_o0jJRORl_Yn6',

    DORMS: {
      KSI: {
        code: 'KSI',
        name: 'KŌSEI',
        theme: 'kosei',
        logoId: '1Bh3uBwVn1SQ21p-_NDWQsTQ0RmcdTUN7'
      },
      TSY: {
        code: 'TSY',
        name: 'TSUKIYOMI',
        theme: 'tsukiyomi',
        logoId: '1FTX4-ufdkV_JIBq1s4URaM435poh_r-_'
      },
      YMY: {
        code: 'YMY',
        name: 'YAMIYO',
        theme: 'yamiyo',
        logoId: '1Pp83Yuci96A5W_TpKA_avwcLekUgDwmS'
      }
    }
  };

  const tableCache = new Map();
  let academicSheetPromise = null;
  let academicSheetPromiseAt = 0;
  let academicInvalidFingerprintPromise = null;
  let academicInvalidFingerprintAt = 0;
  const academicResolvedSheetNames = new Map();
  let lastStudentCache = null;

  async function getStudentData(inputId) {
    try {
      /*
       * getMasterStudentById() sekarang juga membaca sheet GRADUATED.
       * Bila ID sudah menjadi alumni, data GRADUATED menjadi sumber utama
       * profil sementara data master lama (jika masih ada) hanya dipakai
       * sebagai fallback untuk field yang tidak tersedia di GRADUATED.
       */
      const master = await getMasterStudentById(inputId);
      const dorm = getDormById(master.studentId, master.dormName);
      const xProfile = buildXProfile(master.usernameValue);

      /*
       * Alumni tidak lagi diperlakukan sebagai siswa ACTIVE/ON LEAVE.
       * History pekerjaan, keuangan, dan point tetap dicoba berdasarkan ID
       * agar data lama yang masih tersedia tidak hilang dari halaman profil.
       */
      const [status, occupations, financeBalance, studentPoint, postGraduationResidentActive] =
        await Promise.all([
          master.isGraduated
            ? Promise.resolve({
                code: 'GRADUATED',
                label: 'GRADUATED',
                theme: 'graduated'
              })
            : safeResult(() => getLeaveStatus(master.studentId), {
                code: 'ACTIVE', label: 'ACTIVE', theme: 'active'
              }),
          master.isGraduated
            ? Promise.resolve([])
            : safeResult(() => getOccupationsById(master.studentId), []),
          master.isGraduated
            ? safeResult(() => getFinanceBalanceById(
                master.studentId,
                master.graduatedData && master.graduatedData.postGraduationId,
                true
              ), '')
            : safeResult(() => getFinanceBalanceById(master.studentId), '-'),
          master.isGraduated
            ? Promise.resolve(emptyPointData())
            : safeResult(() => getStudentPointData(master.studentId), emptyPointData()),
          master.isGraduated && master.graduatedData && master.graduatedData.postGraduationId
            ? safeResult(
                () => isActiveJmcResident(master.graduatedData.postGraduationId),
                false
              )
            : Promise.resolve(false)
        ]);

      const previousAcademic =
        lastStudentCache && lastStudentCache.id === master.studentId
          ? lastStudentCache.academicRecords
          : null;

      const response = {
        success: true,
        data: {
          namaLatin: master.namaLatin || '-',
          namaKanji: master.namaKanji || '-',
          nomorId: master.studentId,
          usernameX: xProfile.username || '-',
          usernameXLink: xProfile.url || '',
          tingkatKelas: master.isGraduated ? 'GRADUATED' : (master.currentGrade || '-'),
          rank: master.currentRank || '-',
          asrama: dorm,
          tanggalLahir: master.isGraduated ? (master.birthDate || '') : (master.birthDate || '-'),
          enrollmentDate: master.isGraduated ? (master.enrollmentDate || '') : '',
          graduationDate: master.isGraduated ? (master.graduationDate || '') : '',
          status,
          isGraduated: Boolean(master.isGraduated),
          postGraduationId: master.isGraduated && master.graduatedData
            ? (master.graduatedData.postGraduationId || '')
            : '',
          postGraduationResidentActive: Boolean(postGraduationResidentActive),
          daftarPekerjaan: occupations,
          jumlahPekerjaan: occupations.length,
          financeBalance,
          studentPoint,
          idCard: buildMediaInfo(master.idCardValue, 'w1600'),
          foto: buildPhotoInfo(master.studentId, master.photoValue, 'w1200'),
          generatedAt: Date.now()
        }
      };

      lastStudentCache = {
        id: master.studentId,
        master,
        dorm,
        academicRecords: previousAcademic
      };

      return response;
    } catch (error) {
      return {
        success: false,
        message: error && error.message
          ? error.message
          : 'Terjadi kesalahan saat membaca data siswa.'
      };
    }
  }

  async function getAcademicData(inputId) {
    try {
      const studentId = normalizeId(inputId);
      if (!studentId) throw new Error('Nomor ID Gakusei tidak valid.');

      let master;
      let dorm;

      if (lastStudentCache && lastStudentCache.id === studentId) {
        master = lastStudentCache.master;
        dorm = lastStudentCache.dorm;
      } else {
        master = await getMasterStudentById(studentId);
        dorm = getDormById(master.studentId, master.dormName);
      }

      /*
       * Untuk alumni, UI menampilkan grade GRADUATED tetapi engine Academic
       * Record tetap memakai 7 NENSEI sebagai anchor inferensi timeline.
       * Ini menjaga semester historis yang label Nensei-nya tidak terbaca
       * agar tetap terpetakan secara konsisten.
       */
      const academicGradeAnchor = master.isGraduated
        ? '7 NENSEI'
        : master.currentGrade;

      let academicRecords = await getAcademicRecordData(
        master.studentId,
        dorm.code,
        academicGradeAnchor
      );

      academicRecords = attachGraduatedAcademicRecord(academicRecords, master);

      lastStudentCache = {
        id: master.studentId,
        master,
        dorm,
        academicRecords
      };

      return {
        success: true,
        data: academicRecords
      };
    } catch (error) {
      return {
        success: false,
        message: error && error.message
          ? error.message
          : 'Academic Records tidak dapat dimuat.'
      };
    }
  }

  async function getAcademicPdfPayload(inputId, semesterSheetName, mode) {
    const studentId = normalizeId(inputId);
    let master;
    let dorm;
    let academicData;

    if (lastStudentCache && lastStudentCache.id === studentId) {
      master = lastStudentCache.master;
      dorm = lastStudentCache.dorm;

      if (
        lastStudentCache.academicRecords &&
        Array.isArray(lastStudentCache.academicRecords.records)
      ) {
        academicData = lastStudentCache.academicRecords;
      } else {
        const academicGradeAnchor = master.isGraduated ? '7 NENSEI' : master.currentGrade;
        academicData = await getAcademicRecordData(master.studentId, dorm.code, academicGradeAnchor);
        academicData = attachGraduatedAcademicRecord(academicData, master);
        lastStudentCache.academicRecords = academicData;
      }
    } else {
      master = await getMasterStudentById(studentId);
      dorm = getDormById(master.studentId, master.dormName);
      const academicGradeAnchor = master.isGraduated ? '7 NENSEI' : master.currentGrade;
      academicData = await getAcademicRecordData(master.studentId, dorm.code, academicGradeAnchor);
      academicData = attachGraduatedAcademicRecord(academicData, master);
      lastStudentCache = {
        id: master.studentId,
        master,
        dorm,
        academicRecords: academicData
      };
    }

    academicData = attachGraduatedAcademicRecord(academicData, master);
    if (lastStudentCache && lastStudentCache.id === master.studentId) {
      lastStudentCache.academicRecords = academicData;
    }

    const available = (academicData.records || [])
      .filter(record => record && record.sourceAvailable !== false)
      .slice()
      .sort(sortAcademicOldest);

    if (!available.length) {
      throw new Error('Data rapor siswa tidak ditemukan pada seluruh sheet A.R.');
    }

    const normalizedMode = String(mode || 'semester').toLowerCase();
    let records;

    if (normalizedMode === 'transcript') {
      records = available;
    } else {
      records = available.filter(record =>
        record.sheetName === String(semesterSheetName || '').trim()
      );
      if (!records.length) {
        throw new Error('Data nilai siswa tidak ditemukan pada semester tersebut.');
      }
    }

    const contributions = normalizedMode === 'transcript'
      ? await safeResult(
          () => getTranscriptContributionsById(master, available),
          []
        )
      : [];

    const unrecordedAchievements = normalizedMode === 'transcript'
      ? await readUnrecordedAchievements(academicData, master)
      : [];

    const fileName = normalizedMode === 'transcript'
      ? `MAHOUTOKORO_ACADEMIC_RECORDS_${master.studentId}.pdf`
      : `MAHOUTOKORO_STUDENT_ACADEMIC_RECORD_${master.studentId}_${records[0].sheetName}.pdf`;

    return {
      success: true,
      mode: normalizedMode,
      fileName: sanitizeFileName(fileName),
      student: {
        namaLatin: master.namaLatin,
        namaKanji: master.namaKanji,
        nomorId: master.studentId,
        tingkatKelas: master.isGraduated ? 'GRADUATED' : master.currentGrade,
        isGraduated: Boolean(master.isGraduated),
        tanggalLahir: master.birthDate,
        enrollmentDate: master.isGraduated ? (master.enrollmentDate || '') : '',
        graduationDate: master.isGraduated ? (master.graduationDate || '') : '',
        generation: deriveGenerationLabel(master.studentId),
        asrama: dorm
      },
      records,
      contributions,
      unrecordedAchievements,
      matchedRecordCount: available.length,
      totalTimelineCount: available.length,
      /*
       * V131 — preserve the real Academic Record timeline boundary.
       * A semester-only VIEW DETAIL payload contains just one record, so the
       * publication filter must not infer "latest semester" from that one-item
       * payload. Use the same latestSemesterTitle that the Academic Records UI
       * already uses for Publish/Unpublish decisions.
       */
      latestSemesterTitle: String(academicData.latestSemesterTitle || ''),
      generatedDateLatin: formatDateLong(new Date()),
      assets: (() => {
        const headerLogoUrls = makeDriveImageUrls(CONFIG.HEADER_LOGO_ID, 'w1000');
        const dormLogoUrls = dorm.code && CONFIG.DORMS[dorm.code]
          ? makeDriveImageUrls(CONFIG.DORMS[dorm.code].logoId, 'w1000')
          : [];
        const photoMedia = buildPhotoInfo(master.studentId, master.photoValue, 'w1600');
        const headmasterStampUrls = makeDriveImageUrls(CONFIG.HEADMASTER_STAMP_ID, 'w1000');
        const studentAffairsStampUrls = makeDriveImageUrls(CONFIG.STUDENT_AFFAIRS_STAMP_ID, 'w1000');

        return {
          headerLogo: headerLogoUrls[0] || '',
          headerLogoUrls,
          dormLogo: dormLogoUrls[0] || '',
          dormLogoUrls,
          photo: photoMedia.previewUrl || '',
          photoUrls: photoMedia.previewUrls || [],
          headmasterStamp: headmasterStampUrls[0] || '',
          headmasterStampUrls,
          studentAffairsStamp: studentAffairsStampUrls[0] || '',
          studentAffairsStampUrls
        };
      })()
    };
  }

  async function getCurrentNenseiRecap() {
    try {
      /*
       * ALL GAKUSEI memakai database siswa utama, bukan sheet academic.
       * Sumber grade adalah kolom G pada PENDATAAN GAKUSEI. Karena range
       * master dimulai dari kolom C, nilai kolom G tersimpan sebagai row[4]
       * dan tersedia sebagai master.currentGrade.
       */
      const [masterMap, leaveStatusMap] = await Promise.all([
        getMasterStudentMap(),
        getLeaveStatusMap()
      ]);

      const rows = [];
      const dormOrder = { KSI: 1, TSY: 2, YMY: 3 };

      Object.entries(masterMap).forEach(([studentId, master]) => {
        if (!studentId || !isLikelyStudentId(studentId)) return;

        const dorm = getDormById(studentId, master.dormName || '');
        const nensei = extractMasterGradeNensei(master.currentGrade || '');
        const status = leaveStatusMap[studentId] || {
          code: 'ACTIVE',
          label: 'ACTIVE',
          theme: 'active'
        };

        rows.push({
          nomorId: studentId,
          namaLatin: master.namaLatin || '-',
          namaKanji: master.namaKanji || '-',
          usernameX: master.usernameX || '-',
          usernameXLink: master.usernameXLink || '',
          asrama: dorm.name,
          dormCode: dorm.code || '',
          photoUrls: buildPhotoInfo(studentId, master.photoValue, 'w240').previewUrls || [],
          crestUrls: buildMediaInfo(dorm.logoUrl, 'w160').previewUrls || [],
          nensei,
          nenseiLabel: nensei ? `${nensei} NENSEI` : 'NENSEI NOT DETECTED',
          studentRank: master.currentRank || '-',
          statusCode: status.code || 'ACTIVE',
          statusLabel: status.label || 'ACTIVE'
        });
      });

      rows.sort((a, b) =>
        ((a.nensei || 999) - (b.nensei || 999)) ||
        ((dormOrder[a.dormCode] || 99) - (dormOrder[b.dormCode] || 99)) ||
        a.nomorId.localeCompare(b.nomorId)
      );

      /*
       * Grup dibuat dinamis dari seluruh nilai 年生 di kolom G. Dengan ini
       * 7年生/七年生 otomatis menjadi 7 NENSEI dan tidak masuk undetected.
       */
      const detectedLevels = Array.from(new Set(
        rows.map(row => Number(row.nensei)).filter(level => level > 0)
      )).sort((a, b) => a - b);

      const groups = detectedLevels.map(level => ({
        nensei: level,
        title: `${level} NENSEI`,
        rows: rows.filter(row => row.nensei === level)
      }));

      const undetectedRows = rows.filter(row => !row.nensei);
      if (undetectedRows.length) {
        groups.push({
          nensei: 0,
          title: 'NENSEI NOT DETECTED',
          rows: undetectedRows
        });
      }

      const summary = {
        total: rows.length,
        active: rows.filter(row => row.statusCode === 'ACTIVE').length,
        onLeave: rows.filter(row => row.statusCode === 'ON_LEAVE').length,
        detected: rows.filter(row => row.nensei > 0).length,
        undetected: undetectedRows.length,
        byNensei: {}
      };

      detectedLevels.forEach(level => {
        summary.byNensei[level] = rows.filter(row => row.nensei === level).length;
      });

      return {
        success: true,
        sourceTitle: CONFIG.MASTER_SHEET,
        sourceSpreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
        generatedAt: formatDateTime(new Date()),
        summary,
        groups,
        rows
      };
    } catch (error) {
      return {
        success: false,
        message: `Daftar siswa tidak dapat dimuat: ${error.message || error}`
      };
    }
  }

  function extractMasterGradeNensei(value) {
    const text = String(value || '')
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) return 0;

    /* Format utama kolom G: 7年生, ７年生, 7 年生. */
    const arabicJapanese = text.match(/(?:^|[^0-9])(\d{1,2})\s*年\s*生?/);
    if (arabicJapanese) return normalizeMasterNenseiNumber(arabicJapanese[1]);

    /* Format Kanji: 七年生, 第七学年, 十年生, dan seterusnya. */
    const kanjiJapanese = text.match(/(?:第\s*)?([〇零一二三四五六七八九十]+)\s*(?:年\s*生?|学年)/);
    if (kanjiJapanese) {
      return normalizeMasterNenseiNumber(japaneseGradeNumber(kanjiJapanese[1]));
    }

    const normalized = text
      .toUpperCase()
      .replace(/[＿_／/\\|()[\]{}]/g, ' ')
      .replace(/[.:：;；,，・•·–—−-]+/g, ' ')
      .replace(/NEN\s*SEI/g, 'NENSEI')
      .replace(/\s+/g, ' ')
      .trim();

    const labelled = normalized.match(
      /(?:^|[^0-9])(\d{1,2})\s*(?:ST|ND|RD|TH)?\s*(?:NENSEI|GRADE|YEAR|LEVEL|TINGKAT|KELAS)(?:$|[^A-Z0-9])/i
    ) || normalized.match(
      /(?:NENSEI|GRADE|YEAR|LEVEL|TINGKAT|KELAS)\s*(\d{1,2})(?:ST|ND|RD|TH)?(?:$|[^0-9])/i
    );
    if (labelled) return normalizeMasterNenseiNumber(labelled[1]);

    /* Fallback untuk kolom G yang hanya diisi angka, termasuk angka 7. */
    const direct = normalized.match(/^\s*(\d{1,2})\s*$/);
    return direct ? normalizeMasterNenseiNumber(direct[1]) : 0;
  }

  function japaneseGradeNumber(value) {
    const text = String(value || '').trim();
    if (!text) return 0;

    const digits = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

    if (text === '十') return 10;
    if (text.includes('十')) {
      const parts = text.split('十');
      const tens = parts[0] ? (digits[parts[0]] || 0) : 1;
      const ones = parts[1] ? (digits[parts[1]] || 0) : 0;
      return tens * 10 + ones;
    }

    if (text.length === 1 && Object.prototype.hasOwnProperty.call(digits, text)) {
      return digits[text];
    }

    const joined = Array.from(text).map(character => digits[character]).join('');
    const number = Number(joined);
    return Number.isFinite(number) ? number : 0;
  }

  function normalizeMasterNenseiNumber(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= 20 ? number : 0;
  }

  async function getLeaveStatusMap() {
    const table = await fetchTable({
      spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
      sheet: CONFIG.LEAVE_SHEET,
      range: 'D2:K'
    });

    const map = {};
    (table.display || []).forEach(row => {
      const studentId = normalizeId(row[0]);
      if (!studentId) return;

      const leaveFinishedValue = String(row[7] ?? '').trim();
      map[studentId] = leaveFinishedValue !== ''
        ? { code: 'ACTIVE', label: 'ACTIVE', theme: 'active' }
        : { code: 'ON_LEAVE', label: 'ON LEAVE', theme: 'leave' };
    });

    return map;
  }

  async function getPromotionRecap(requestedSheetName = '') {
    try {
      const sheets = await discoverAcademicSheets(false);
      if (!sheets.length) {
        throw new Error('Tidak ada sheet A.R. yang ditemukan melalui gviz.');
      }

      const requestedNumber = extractSemesterNumber(requestedSheetName);
      let selectedSheet = '';

      if (requestedNumber >= 0) {
        selectedSheet = sheets.find(
          sheetName => extractSemesterNumber(sheetName) === requestedNumber
        ) || '';
        if (!selectedSheet) {
          throw new Error('Semester A.R. yang dipilih tidak ditemukan.');
        }
      } else {
        selectedSheet = sheets[sheets.length - 1];
      }

      const [{ display }, masterMap] = await Promise.all([
        fetchTable({
          spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
          sheet: selectedSheet,
          range: 'A:AJ'
        }),
        getMasterStudentMap()
      ]);

      const rows = [];
      const seen = new Set();
      const nenseiByRow = buildNenseiByRow(display);

      display.forEach((row, index) => {
        const studentId = normalizeId(row[5]);
        if (!studentId || !isLikelyStudentId(studentId) || seen.has(studentId)) return;
        seen.add(studentId);

        const master = masterMap[studentId] || {};
        const dorm = getDormById(studentId, master.dormName || '');
        rows.push({
          nomorId: studentId,
          namaLatin: master.namaLatin || '-',
          namaKanji: master.namaKanji || '-',
          asrama: dorm.name,
          dormCode: dorm.code || '',
          photoUrls: buildPhotoInfo(studentId, master.photoValue, 'w240').previewUrls || [],
          crestUrls: buildMediaInfo(dorm.logoUrl, 'w160').previewUrls || [],
          nenseiLabel: nenseiByRow[index]
            ? `${nenseiByRow[index]} NENSEI`
            : 'NENSEI NOT DETECTED',
          gradeStatus: cleanAcademicText(row[33]),
          rankingResult: cleanAcademicText(row[34]),
          remarks: cleanAcademicText(row[35])
        });
      });

      /*
       * V168 — alumni are removed from PENDATAAN GAKUSEI once they graduate, so
       * older semesters used to list them as "-". Their name and photo now come
       * from the GRADUATED sheet.
       */
      if (rows.some(row => !masterMap[row.nomorId])) {
        const register = await getGraduatedGakusei();
        const alumni = new Map();
        (register.success ? register.waves : []).forEach(wave =>
          wave.rows.forEach(row => alumni.set(row.nomorId, row))
        );
        rows.forEach(row => {
          const alumnus = masterMap[row.nomorId] ? null : alumni.get(row.nomorId);
          if (!alumnus) return;
          row.namaLatin = alumnus.namaLatin;
          row.namaKanji = alumnus.namaKanji || '-';
          row.photoUrls = alumnus.photoUrls;
        });
      }

      const dormOrder = { KSI: 1, TSY: 2, YMY: 3 };
      rows.sort((a, b) =>
        ((dormOrder[a.dormCode] || 99) - (dormOrder[b.dormCode] || 99)) ||
        a.nomorId.localeCompare(b.nomorId)
      );

      const summary = {
        total: rows.length,
        promoted: rows.filter(row => /PROMOTED/i.test(row.gradeStatus)).length,
        retained: rows.filter(row => /RETAINED/i.test(row.gradeStatus)).length,
        unspecified: 0
      };
      summary.unspecified = summary.total - summary.promoted - summary.retained;

      return {
        success: true,
        semesterTitle: selectedSheet,
        semesterNumber: extractSemesterNumber(selectedSheet),
        generatedAt: formatDateTime(new Date()),
        generatedDateLatin: formatDateLong(new Date()),
        assets: {
          headerLogoUrls: makeDriveImageUrls(CONFIG.HEADER_LOGO_ID, 'w1000'),
          headmasterStampUrls: makeDriveImageUrls(CONFIG.HEADMASTER_STAMP_ID, 'w1000'),
          studentAffairsStampUrls: makeDriveImageUrls(CONFIG.STUDENT_AFFAIRS_STAMP_ID, 'w1000')
        },
        summary,
        rows
      };
    } catch (error) {
      return {
        success: false,
        message: `Rekap promotion tidak dapat dimuat: ${error.message || error}`
      };
    }
  }

  async function getLatestPromotionRecap() {
    return getPromotionRecap('');
  }

  async function getMasterStudentById(inputId) {
    const requestedId = normalizeId(inputId);
    if (!requestedId) throw new Error('Masukkan nomor ID Gakusei terlebih dahulu.');

    /*
     * GRADUATED columns (range D:R):
     * D former Gakusei ID (search key), E post-graduation/JMC resident ID,
     * F Latin name, G Kanji name, H X username,
     * I Devoted Student Subject, J Devoted Student Title,
     * K Devoted Student Score, L Devoted Student Kōron,
     * M Study Completion Certificate, N Student Photo, O Date of Birth,
     * P Devoted Student Kōron Cover, Q Enrollment Date, R Graduation Date.
     */
    const [masterTable, graduatedTable] = await Promise.all([
      safeResult(() => fetchTable({
        spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
        sheet: CONFIG.MASTER_SHEET,
        range: 'C2:N'
      }), { display: [], raw: [] }),
      safeResult(() => fetchTable({
        spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
        sheet: CONFIG.GRADUATED_SHEET,
        range: 'D2:R'
      }), { display: [], raw: [] }),
      ownPhotosSoon()
    ]);

    const masterIndex = masterTable.display.findIndex(row => idsMatch(row[2], requestedId));

    let graduatedIndex = -1;
    for (let index = graduatedTable.display.length - 1; index >= 0; index--) {
      if (idsMatch(graduatedTable.display[index] && graduatedTable.display[index][0], requestedId)) {
        graduatedIndex = index;
        break;
      }
    }

    /*
     * Bila ID tercatat di GRADUATED, record alumni selalu menjadi sumber
     * utama walaupun baris lama masih tertinggal di PENDATAAN GAKUSEI.
     */
    if (graduatedIndex >= 0) {
      const displayRow = graduatedTable.display[graduatedIndex] || [];
      const rawRow = graduatedTable.raw[graduatedIndex] || [];
      const fallbackDisplay = masterIndex >= 0 ? (masterTable.display[masterIndex] || []) : [];
      const fallbackRaw = masterIndex >= 0 ? (masterTable.raw[masterIndex] || []) : [];

      const postGraduationId = String(
        chooseCellValue(displayRow[1], rawRow[1]) || ''
      ).trim();
      const enrollmentDate = String(displayRow[13] == null ? '' : displayRow[13]).trim();
      const graduationDate = String(displayRow[14] == null ? '' : displayRow[14]).trim();

      return {
        studentId: normalizeId(displayRow[0]),
        namaLatin: displayRow[2] || fallbackDisplay[0] || '-',
        namaKanji: displayRow[3] || fallbackDisplay[1] || '-',
        usernameValue: chooseCellValue(displayRow[4], rawRow[4]) ||
          chooseCellValue(fallbackDisplay[3], fallbackRaw[3]),
        currentGrade: 'GRADUATED',
        currentRank: '-',
        dormName: fallbackDisplay[6] || '',
        birthDate: String(displayRow[11] || '').trim(),
        enrollmentDate,
        graduationDate,
        idCardValue: chooseCellValue(displayRow[9], rawRow[9]),
        photoValue: chooseCellValue(displayRow[10], rawRow[10]) ||
          chooseCellValue(fallbackDisplay[11], fallbackRaw[11]),
        isGraduated: true,
        graduatedData: {
          postGraduationId,
          devotedStudentSubject: cleanAcademicText(displayRow[5]),
          devotedStudentTitle: cleanAcademicText(displayRow[6]),
          devotedStudentScore: cleanAcademicMark(displayRow[7]),
          devotedStudentFileValue: chooseCellValue(displayRow[8], rawRow[8]),
          devotedStudentCoverValue: chooseCellValue(displayRow[12], rawRow[12]),
          studyCompletionCertificateValue: chooseCellValue(displayRow[9], rawRow[9]),
          photoValue: chooseCellValue(displayRow[10], rawRow[10]),
          birthDate: String(displayRow[11] || '').trim(),
          enrollmentDate,
          graduationDate
        }
      };
    }

    if (masterIndex < 0) throw new Error('Nomor ID Gakusei tidak ditemukan.');

    const displayRow = masterTable.display[masterIndex] || [];
    const rawRow = masterTable.raw[masterIndex] || [];

    return {
      studentId: normalizeId(displayRow[2]),
      namaLatin: displayRow[0] || '-',
      namaKanji: displayRow[1] || '-',
      usernameValue: chooseCellValue(displayRow[3], rawRow[3]),
      currentGrade: displayRow[4] || '-',
      currentRank: displayRow[5] || '-',
      dormName: displayRow[6] || '',
      birthDate: displayRow[7] || '-',
      enrollmentDate: '',
      graduationDate: '',
      idCardValue: chooseCellValue(displayRow[10], rawRow[10]),
      photoValue: chooseCellValue(displayRow[11], rawRow[11]),
      isGraduated: false,
      graduatedData: null
    };
  }

  function attachGraduatedAcademicRecord(academicData, master) {
    if (!master || !master.isGraduated || !master.graduatedData) {
      return academicData;
    }

    const source = master.graduatedData;
    const normalRecords = (academicData && Array.isArray(academicData.records)
      ? academicData.records
      : [])
      .filter(record => record && record.recordType !== 'GRADUATED_DEVOTED');

    const devotedRecord = {
      sourceAvailable: true,
      sourceMessage: '',
      recordType: 'GRADUATED_DEVOTED',
      isGraduatedDevoted: true,
      sheetName: CONFIG.GRADUATED_SHEET,
      semesterTitle: 'DEVOTED STUDENT',
      semesterNumber: 1000000,
      semesterSortKey: 1000000,
      sheetIndex: 1000000,
      nensei: 7,
      nenseiLabel: '7 NENSEI',
      devotedStudentSubject: source.devotedStudentSubject || '-',
      devotedStudentTitle: source.devotedStudentTitle || '-',
      devotedStudentScore: source.devotedStudentScore || '-',
      devotedStudentFile: buildMediaInfo(source.devotedStudentFileValue, 'w1800'),
      devotedStudentCover: buildMediaInfo(source.devotedStudentCoverValue, 'w1800'),
      subjects: [],
      participation: {},
      totalGp: '-',
      totalFhp: '-',
      gradeStatus: 'GRADUATED',
      rankingResult: '-',
      remarks: '-',
      averageNumberMark: source.devotedStudentScore || '-'
    };

    const records = [...normalRecords, devotedRecord].sort(sortAcademicNewest);
    return {
      ...(academicData || {}),
      available: records.length > 0,
      records,
      timelineSemesterSheets: records.length,
      matchedSemesterSheets: records.length,
      message: ''
    };
  }

  
async function getMasterStudentMap() {
  const [table] = await Promise.all([fetchTable({
    spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
    sheet: CONFIG.MASTER_SHEET,
    range: 'C2:N'
  }), ownPhotosSoon()]);
  const map = {};
  table.display.forEach((displayRow, index) => {
    const rawRow = table.raw[index] || [];
    const id = normalizeId(displayRow[2]);
    if (!id) return;
    const xProfile = buildXProfile(displayRow[3] || '');
    const photoMedia = buildPhotoInfo(id, chooseCellValue(displayRow[11], rawRow[11]), 'w1200');
    const dorm = getDormById(id, displayRow[6] || '');
    map[id] = {
      namaLatin: displayRow[0] || '-',
      namaKanji: displayRow[1] || '-',
      usernameValue: chooseCellValue(displayRow[3], rawRow[3]),
      usernameX: xProfile.username || '-',
      usernameXLink: xProfile.url || '',
      currentGrade: displayRow[4] || '-',
      currentRank: displayRow[5] || '-',
      dormName: displayRow[6] || '',
      dormCode: dorm.code || '',
      dormTheme: dorm.theme || 'unknown',
      dormLogoUrl: dorm.logoUrl || '',
      dormLogoUrls: Array.isArray(dorm.logoUrls) ? dorm.logoUrls : [],
      photoValue: chooseCellValue(displayRow[11], rawRow[11]),
      photoPreviewUrl: photoMedia.previewUrl || '',
      photoPreviewUrls: photoMedia.previewUrls || []
    };
  });
  return map;
}

function getDormById(id, fallbackDormName) {
    const normalized = normalizeId(id);
    const code = ['KSI', 'TSY', 'YMY'].find(item => normalized.includes(item)) || '';
    if (code && CONFIG.DORMS[code]) {
      const dorm = CONFIG.DORMS[code];
      return {
        code: dorm.code,
        name: dorm.name,
        theme: dorm.theme,
        logoUrl: makeDriveImageUrl(dorm.logoId, 'w700'),
        logoUrls: makeDriveImageUrls(dorm.logoId, 'w700'),
        logoOpenUrl: makeDriveViewUrl(dorm.logoId),
        recognized: true
      };
    }
    return {
      code: '',
      name: String(fallbackDormName || 'UNASSIGNED').trim() || 'UNASSIGNED',
      theme: 'unknown',
      logoUrl: '',
      logoUrls: [],
      logoOpenUrl: '',
      recognized: false
    };
  }

  async function getLeaveStatus(id) {
    /*
     * Sheet CUTI:
     * - Kolom D = nomor ID Gakusei (kunci pencarian)
     * - Kolom K = penanda bahwa masa cuti sudah selesai
     *
     * Baris terakhir untuk ID yang sama dipakai agar riwayat cuti lama
     * yang sudah selesai tidak menimpa pengajuan cuti yang lebih baru.
     */
    const table = await fetchTable({
      spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
      sheet: CONFIG.LEAVE_SHEET,
      range: 'D2:K'
    });

    const matchingRows = table.display.filter(row => idsMatch(row[0], id));

    // Tidak pernah tercatat di sheet CUTI = masih aktif.
    if (!matchingRows.length) {
      return { code: 'ACTIVE', label: 'ACTIVE', theme: 'active' };
    }

    const latestLeaveRow = matchingRows[matchingRows.length - 1];
    const leaveFinishedValue = String(latestLeaveRow[7] ?? '').trim(); // K

    // Kolom K terisi = cuti selesai, status kembali ACTIVE.
    if (leaveFinishedValue !== '') {
      return { code: 'ACTIVE', label: 'ACTIVE', theme: 'active' };
    }

    return { code: 'ON_LEAVE', label: 'ON LEAVE', theme: 'leave' };
  }

  async function getOccupationsById(id) {
    const table = await fetchTable({
      spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
      sheet: CONFIG.JOB_SHEET,
      range: 'B9:G'
    });

    let currentWorkplace = '';
    const result = [];
    const seen = new Set();

    table.display.forEach(row => {
      const rowId = String(row[2] || '').trim();
      const position = String(row[4] || '').trim();
      const section = getJobSectionTitle(row);

      if (section) {
        currentWorkplace = section.replace(/\s+/g, ' ').trim();
        return;
      }

      if (!rowId || !idsMatch(rowId, id) || !position) return;
      const workplace = currentWorkplace || 'UNSPECIFIED WORKPLACE';
      const key = `${workplace}|${position}`.toUpperCase();
      if (seen.has(key)) return;
      seen.add(key);
      result.push({ workplace, position });
    });

    return result;
  }

  function getJobSectionTitle(row) {
    const values = (row || []).map(value => String(value || '').trim());
    const rowId = values[2] || '';
    if (rowId && isLikelyStudentId(rowId)) return '';

    const nonEmpty = values.filter(Boolean);
    const firstText = nonEmpty[0] || '';
    if (!firstText || isGenericJobHeading(firstText)) return '';

    const upperTitle = firstText === firstText.toUpperCase() &&
      firstText.length >= 3 && !/\d{3,}/.test(firstText);

    return (!rowId && (nonEmpty.length <= 2 || upperTitle)) ? firstText : '';
  }

  function isGenericJobHeading(value) {
    const text = String(value || '')
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
    if (!text) return true;
    return [
      'NO', 'NAMA', 'NO. ID', 'NO ID', 'NOMOR ID',
      'USERNAME', 'POSISI', 'MASA JABATAN'
    ].includes(text) || text.includes('TABEL JABATAN');
  }

  async function getFinanceBalanceById(id, fallbackId = '', emptyWhenMissing = false) {
    const table = await fetchTable({
      spreadsheetId: CONFIG.FINANCE_SPREADSHEET_ID,
      sheet: CONFIG.FINANCE_SHEET,
      range: 'C2:H'
    });

    const candidates = [id, fallbackId]
      .map(value => String(value == null ? '' : value).trim())
      .filter(Boolean);

    for (const candidate of candidates) {
      const found = table.display.find(row => idsMatch(row[0], candidate));
      if (!found) continue;
      const balance = String(found[5] == null ? '' : found[5]).trim();
      /* an alumnus with an empty row can still have a balance under the JMC ID */
      if (balance) return balance;
    }

    return emptyWhenMissing ? '' : '-';
  }

  async function isActiveJmcResident(residentId) {
    const normalizedResidentId = normalizeId(residentId);
    if (!normalizedResidentId) return false;

    const table = await fetchTable({
      spreadsheetId: CONFIG.JMC_RESIDENT_SPREADSHEET_ID,
      sheet: CONFIG.JMC_RESIDENT_SHEET,
      range: 'C:C'
    });

    const displayRows = Array.isArray(table.display) ? table.display : [];
    const rawRows = Array.isArray(table.raw) ? table.raw : [];

    for (let index = 0; index < Math.max(displayRows.length, rawRows.length); index++) {
      const displayValue = displayRows[index] ? displayRows[index][0] : '';
      const rawValue = rawRows[index] ? rawRows[index][0] : '';
      if (
        idsMatch(displayValue, normalizedResidentId) ||
        idsMatch(rawValue, normalizedResidentId)
      ) {
        return true;
      }
    }

    return false;
  }

  function emptyPointData() {
    return {
      available: false,
      semesterTitle: 'CURRENT SEMESTER',
      totals: { gp: '0', rp: '0', fhp: '0' },
      logs: [],
      message: 'Student Point Log tidak dapat dimuat.',
      spreadsheetUpdatedAt: ''
    };
  }

  async function getStudentPointData(id) {
    const result = emptyPointData();
    const [semesterTable, recapTable, logTable] = await Promise.all([
      fetchTable({
        spreadsheetId: CONFIG.POINT_SPREADSHEET_ID,
        sheet: CONFIG.POINT_RECAP_SHEET,
        range: 'A9:Z9'
      }),
      fetchTable({
        spreadsheetId: CONFIG.POINT_SPREADSHEET_ID,
        sheet: CONFIG.POINT_RECAP_SHEET,
        range: 'F:L'
      }),
      fetchTable({
        spreadsheetId: CONFIG.POINT_SPREADSHEET_ID,
        sheet: CONFIG.POINT_LOG_SHEET,
        range: 'C:I'
      })
    ]);

    const semesterTitle = (semesterTable.display[0] || []).find(value =>
      String(value || '').trim()
    ) || 'CURRENT SEMESTER';

    const totals = { gp: '0', rp: '0', fhp: '0' };
    for (let index = recapTable.display.length - 1; index >= 0; index--) {
      const row = recapTable.display[index];
      if (!idsMatch(row[0], id)) continue;
      totals.gp = normalizeDisplayPoint(row[4]);
      totals.rp = normalizeDisplayPoint(row[5]);
      totals.fhp = normalizeDisplayPoint(row[6]);
      break;
    }

    const semesterPeriod = extractDateRangeFromText(semesterTitle);
    const logs = [];
    let newestTimestamp = null;

    logTable.display.forEach((displayRow, index) => {
      if (!idsMatch(displayRow[0], id)) return;
      const rawRow = logTable.raw[index] || [];
      const timestamp = coerceDate(rawRow[6]) || coerceDate(displayRow[6]);

      if (semesterPeriod && timestamp &&
          (timestamp < semesterPeriod.start || timestamp > semesterPeriod.end)) {
        return;
      }

      if (timestamp && (!newestTimestamp || timestamp > newestTimestamp)) {
        newestTimestamp = timestamp;
      }

      logs.push({
        date: timestamp ? formatDateTime(timestamp) : (displayRow[6] || '-'),
        timestamp: timestamp ? timestamp.getTime() : 0,
        description: String(displayRow[1] || '').trim() || '-',
        gp: buildPointDisplay(displayRow[3], 'GP'),
        rp: buildPointDisplay(displayRow[4], 'RP'),
        fhp: buildPointDisplay(displayRow[5], 'FHP')
      });
    });

    logs.sort((a, b) => b.timestamp - a.timestamp);

    return {
      available: true,
      semesterTitle,
      totals,
      logs,
      message: logs.length
        ? ''
        : 'No point log was found for this student in the current semester.',
      spreadsheetUpdatedAt: newestTimestamp ? formatDateTime(newestTimestamp) : ''
    };
  }

  async function getCurrentGpRanking() {
    try {
      const [semesterTable, logTable, masterMap] = await Promise.all([
        fetchTable({
          spreadsheetId: CONFIG.POINT_SPREADSHEET_ID,
          sheet: CONFIG.POINT_RECAP_SHEET,
          range: 'A9:Z9',
          bypassCache: true
        }),
        fetchTable({
          spreadsheetId: CONFIG.POINT_SPREADSHEET_ID,
          sheet: CONFIG.POINT_LOG_SHEET,
          range: 'C:I',
          bypassCache: true
        }),
        getMasterStudentMap()
      ]);

      const semesterTitle = (semesterTable.display[0] || []).find(value =>
        String(value || '').trim()
      ) || 'CURRENT SEMESTER';
      const semesterPeriod = extractDateRangeFromText(semesterTitle);

      /*
       * GP dihitung langsung dari sheet LOG POINT yang sama dengan daftar
       * aktivitas siswa. Kolom C = ID, F = GP, dan I = timestamp.
       */
      const gpByStudent = new Map();
      (logTable.display || []).forEach((displayRow, index) => {
        const studentId = normalizeId(displayRow[0]);
        if (!studentId || !isLikelyStudentId(studentId)) return;

        const rawRow = logTable.raw[index] || [];
        const timestamp = coerceDate(rawRow[6]) || coerceDate(displayRow[6]);
        if (
          semesterPeriod && timestamp &&
          (timestamp < semesterPeriod.start || timestamp > semesterPeriod.end)
        ) {
          return;
        }

        const gp = parseFlexibleNumber(displayRow[3]);
        if (gp === null) return;
        gpByStudent.set(studentId, (gpByStudent.get(studentId) || 0) + gp);
      });

      const rows = Object.entries(masterMap)
        .filter(([studentId]) => isLikelyStudentId(studentId))
        .map(([studentId, master]) => ({
          nomorId: studentId,
          namaLatin: master.namaLatin || '-',
          namaKanji: master.namaKanji || '-',
          usernameX: master.usernameX || '-',
          usernameXLink: master.usernameXLink || '',
          dormCode: master.dormCode || '',
          dormTheme: master.dormTheme || 'unknown',
          dormName: master.dormName || '',
          dormLogoUrl: master.dormLogoUrl || '',
          dormLogoUrls: Array.isArray(master.dormLogoUrls) ? master.dormLogoUrls : [],
          photoUrl: master.photoPreviewUrl || '',
          photoUrls: Array.isArray(master.photoPreviewUrls) ? master.photoPreviewUrls : [],
          totalGp: gpByStudent.has(studentId) ? gpByStudent.get(studentId) : 0,
          /* rank: the place by GP; studentRank: the rank written in the sheet */
          studentRank: master.currentRank || '-',
          rank: 0
        }))
        .sort((a, b) =>
          (b.totalGp - a.totalGp) ||
          a.nomorId.localeCompare(b.nomorId)
        );

      /*
       * V129 — Dense GP ranking.
       * Nilai GP yang sama mendapat rank yang sama, tetapi rank berikutnya
       * naik satu tingkat berdasarkan nilai GP unik, bukan jumlah siswa.
       * Contoh: 1, 2, 2, 3 (bukan 1, 2, 2, 4).
       */
      let previousGp = null;
      let currentRank = 0;
      rows.forEach(row => {
        if (previousGp === null || row.totalGp !== previousGp) {
          currentRank += 1;
          previousGp = row.totalGp;
        }
        row.rank = currentRank;
        row.totalGpLabel = `${formatPlainNumber(row.totalGp)}GP`;
      });

      return {
        success: true,
        semesterTitle,
        generatedAt: formatDateTime(new Date()),
        rows,
        totalStudents: rows.length,
        topGp: rows.length ? rows[0].totalGp : 0
      };
    } catch (error) {
      return {
        success: false,
        message: `GP ranking tidak dapat dimuat: ${error.message || error}`
      };
    }
  }

  /*
   * V165 — Graduated Gakusei register.
   * Sheet GRADUATED, range C:R. C = gelombang wisuda (one value per student
   * row, e.g. "Gel. 1"), D = Gakusei ID, F = Latin name, G = Kanji name,
   * N = student photo, R = graduation date. The gelombang is always read from
   * the same row as the student's ID.
   */
  async function getGraduatedGakusei() {
    try {
      const table = await fetchTable({
        spreadsheetId: CONFIG.MASTER_SPREADSHEET_ID,
        sheet: CONFIG.GRADUATED_SHEET,
        range: 'C2:R'
      });

      const byId = new Map();
      (table.display || []).forEach((displayRow, index) => {
        const rawRow = (table.raw || [])[index] || [];
        const studentId = normalizeId(displayRow[1]);
        if (!studentId || !isLikelyStudentId(studentId)) return;
        const dorm = getDormById(studentId, '');
        /* Same rule as the student page: the last row of an ID is the valid one. */
        byId.set(studentId, {
          nomorId: studentId,
          waveLabel: String(displayRow[0] == null ? '' : displayRow[0]).normalize('NFKC').replace(/\s+/g, ' ').trim(),
          namaLatin: String(displayRow[3] || '').trim() || '-',
          namaKanji: String(displayRow[4] || '').trim(),
          graduationDate: String(displayRow[15] == null ? '' : displayRow[15]).trim(),
          photoValue: chooseCellValue(displayRow[11], rawRow[11]),
          dormCode: dorm.code || '',
          dormName: dorm.name || '',
          dormTheme: dorm.theme || 'unknown',
          crestUrls: buildMediaInfo(dorm.logoUrl, 'w160').previewUrls || []
        });
      });

      const rows = Array.from(byId.values());
      if (rows.some(row => !row.photoValue)) {
        const masterMap = await safeResult(() => getMasterStudentMap(), {});
        rows.forEach(row => {
          if (!row.photoValue && masterMap[row.nomorId]) row.photoValue = masterMap[row.nomorId].photoValue || '';
        });
      }
      await ownPhotosSoon();
      rows.forEach(row => {
        row.photoUrls = buildPhotoInfo(row.nomorId, row.photoValue, 'w240').previewUrls || [];
        delete row.photoValue;
      });

      const waves = new Map();
      rows.forEach(row => {
        const match = row.waveLabel.match(/\d+/);
        const number = match ? Number(match[0]) : null;
        const key = number === null ? (row.waveLabel.toUpperCase() || 'NONE') : `#${number}`;
        if (!waves.has(key)) waves.set(key, { number, label: row.waveLabel || 'Unassigned', rows: [] });
        waves.get(key).rows.push(row);
      });

      return {
        success: true,
        generatedAt: formatDateTime(new Date()),
        total: rows.length,
        waves: Array.from(waves.values()).sort((a, b) =>
          (a.number === null ? Infinity : a.number) - (b.number === null ? Infinity : b.number) ||
          a.label.localeCompare(b.label)
        )
      };
    } catch (error) {
      return {
        success: false,
        message: 'The alumni register could not be loaded. Please check your connection and try again.'
      };
    }
  }

  function buildPointDisplay(value, code) {
    const text = String(value == null ? '' : value).trim();
    const numeric = parseFlexibleNumber(text);
    const hasValue = text !== '' && numeric !== null && numeric !== 0;
    if (!hasValue) return { hasValue: false, value: 0, text: '' };
    return {
      hasValue: true,
      value: numeric,
      text: `${numeric > 0 ? '+' : ''}${formatPlainNumber(numeric)}${code}`
    };
  }

  function normalizeDisplayPoint(value) {
    const numeric = parseFlexibleNumber(value);
    return numeric === null ? '0' : formatPlainNumber(numeric);
  }


function academicRecordStorageKey(studentId) {
  return `mahoutokoro-academic-records-v15-v19-ta-guard-${CONFIG.ACADEMIC_SPREADSHEET_ID}-${normalizeId(studentId)}`;
}

function loadStoredAcademicRecords(studentId) {
  try {
    const stored = JSON.parse(localStorage.getItem(academicRecordStorageKey(studentId)) || 'null');
    if (!stored || !Array.isArray(stored.records)) return [];
    return stored.records.filter(record => record && record.sheetName);
  } catch (error) {
    return [];
  }
}

function saveStoredAcademicRecords(studentId, records) {
  try {
    const safeRecords = (Array.isArray(records) ? records : [])
      .filter(record => record && record.sheetName && record.sourceAvailable !== false)
      .map(record => {
        const copy = JSON.parse(JSON.stringify(record));
        delete copy._academicContext;
        copy.cachedAcademicFallback = false;
        return copy;
      });
    localStorage.setItem(academicRecordStorageKey(studentId), JSON.stringify({
      savedAt: Date.now(),
      records: safeRecords
    }));
  } catch (error) {}
}

function restoreFailedAcademicRecords(studentId, records, failedSheetNames) {
  const failed = new Set((failedSheetNames || []).map(name => String(name || '').trim()).filter(Boolean));
  if (!failed.size) return records;

  const currentBySheet = new Map((records || []).map(record => [record.sheetName, record]));
  loadStoredAcademicRecords(studentId).forEach(record => {
    if (!failed.has(record.sheetName) || currentBySheet.has(record.sheetName)) return;
    const restored = JSON.parse(JSON.stringify(record));
    restored.cachedAcademicFallback = true;
    restored.sourceMessage = 'Temporarily restored from the last successful academic synchronization.';
    currentBySheet.set(restored.sheetName, restored);
  });

  return Array.from(currentBySheet.values()).sort(sortAcademicNewest);
}


  async function getAcademicRecordData(studentId, dormCode, currentGrade) {
    const sheets = await discoverAcademicSheets();
    const scanErrors = [];

    const firstPass = await mapLimit(
      sheets,
      CONFIG.ACADEMIC_READ_CONCURRENCY,
      async sheetName => {
        try {
          return await readAcademicSemesterRecord(sheetName, studentId, dormCode);
        } catch (error) {
          return { __failed: true, sheetName, error };
        }
      }
    );

    /*
     * Request GViz kadang gagal sementara ketika banyak semester dimuat.
     * Semester yang gagal tidak langsung dibuang: website mengulangnya
     * secara berurutan agar kartu semester tidak menghilang hanya karena
     * throttling atau gangguan jaringan sesaat.
     */
    for (let index = 0; index < firstPass.length; index++) {
      const result = firstPass[index];
      if (!result || result.__failed !== true) continue;

      await delayService(220);
      try {
        firstPass[index] = await readAcademicSemesterRecord(
          result.sheetName,
          studentId,
          dormCode,
          true
        );
      } catch (retryError) {
        scanErrors.push({
          sheetName: result.sheetName,
          message: retryError.message || String(retryError)
        });
        firstPass[index] = null;
      }
    }

    let records = firstPass
      .filter(record => record && record.__failed !== true)
      .sort(sortAcademicNewest);

    records = restoreFailedAcademicRecords(
      studentId,
      records,
      scanErrors.map(item => item.sheetName)
    );

    resolveMissingAcademicNensei(records, dormCode, currentGrade);

    /*
     * ACHIEVEMENTS is an additive semester companion to Academic Records.
     * A failure in the separate achievement spreadsheet must never suppress
     * or invalidate an otherwise valid Academic Record semester.
     */
    await attachSemesterAchievements(records, studentId);

    records.forEach(record => {
      if (record && record._academicContext) delete record._academicContext;
    });

    saveStoredAcademicRecords(studentId, records);

    return {
      available: records.length > 0,
      records,
      detectedSemesterSheets: sheets.length,
      timelineSemesterSheets: records.length,
      matchedSemesterSheets: records.length,
      missingSemesterSheets: scanErrors.map(item => item.sheetName),
      scanErrors,
      firstSemesterTitle: records.length ? records[records.length - 1].sheetName : '',
      latestSemesterTitle: sheets.length ? sheets[sheets.length - 1] : '',
      message: records.length
        ? ''
        : sheets.length
          ? 'Nomor ID siswa tidak ditemukan di kolom F pada seluruh sheet A.R. yang terdeteksi.'
          : 'Tidak ada sheet semester berformat A.R. yang terdeteksi.'
    };
  }

  async function attachSemesterAchievements(records, studentId) {
    const safeRecords = Array.isArray(records) ? records : [];
    const semesterRecords = safeRecords.filter(record =>
      record &&
      record.sourceAvailable !== false &&
      record.recordType !== 'GRADUATED_DEVOTED' &&
      extractSemesterNumber(record.sheetName || record.semesterTitle) >= 0
    );

    if (!semesterRecords.length) return safeRecords;

    const results = await mapLimit(
      semesterRecords,
      Math.max(1, Number(CONFIG.ACHIEVEMENT_READ_CONCURRENCY) || 1),
      async record => {
        try {
          return await readSemesterAchievements(
            record.sheetName || record.semesterTitle,
            studentId,
            false
          );
        } catch (error) {
          console.warn(
            '[Mahoutokoro Achievements] Semester achievements could not be loaded.',
            {
              sheetName: record.sheetName || record.semesterTitle || '',
              studentId,
              message: error && error.message ? error.message : String(error)
            }
          );
          return [];
        }
      }
    );

    semesterRecords.forEach((record, index) => {
      record.achievements = Array.isArray(results[index]) ? results[index] : [];
    });

    return safeRecords;
  }

  function recordedSemesters(records) {
    return (records || [])
      .filter(record => record && record.recordType !== 'GRADUATED_DEVOTED')
      .map(record => ({
        number: extractSemesterNumber(record.sheetName || record.semesterTitle),
        nensei: Number(record.nensei) || 0,
        promoted: /\bPROMOTED\b|\bNAIK\b|LULUS KE TINGKAT/i.test(String(record.gradeStatus || ''))
      }))
      .filter(record => record.number >= 0)
      .sort((a, b) => a.number - b.number);
  }

  /* 7 Nensei once the records have ended there, otherwise the year the
     student was in at that time. */
  function nenseiTimeline(records, master) {
    const recorded = recordedSemesters(records);
    const last = recorded[recorded.length - 1];
    const currentLevel = master.isGraduated ? 7 : extractMasterGradeNensei(master.currentGrade);
    return number => {
      const before = recorded.filter(record => record.number < number && record.nensei).pop();
      const reached = before ? before.nensei + (before.promoted ? 1 : 0) : 0;
      if (!last || number > last.number) return Math.min(7, Math.max(reached, currentLevel));
      return Math.min(7, reached || recorded[0].nensei);
    };
  }

  /*
   * V174 — achievements that have no Academic Record to sit on.
   * A student who has finished 6 Nensei has no row in the later A.R. value
   * sheets, but can still earn achievements there. Those tabs of the
   * achievement spreadsheet are read directly and returned separately: they
   * belong to the Academic Transcript only, not to the semester timeline.
   */
  async function readUnrecordedAchievements(academicData, master) {
    const recorded = recordedSemesters(academicData && academicData.records);
    const latest = extractSemesterNumber(academicData && academicData.latestSemesterTitle);
    if (latest < 0) return [];

    const known = new Set(recorded.map(record => record.number));
    const missing = [];
    for (let number = Math.max(1, recorded.length ? recorded[0].number - 1 : 1); number <= latest; number++) {
      if (!known.has(number)) missing.push(number);
    }

    const levelAt = nenseiTimeline(academicData && academicData.records, master);

    const found = await mapLimit(missing, 4, async number => {
      try {
        return (await readSemesterAchievements(`${number} A.R.`, master.studentId, false))
          .map(item => ({
            ...item,
            semesterNumber: number,
            nensei: `${levelAt(number) || 7} NENSEI`
          }));
      } catch (error) {
        console.warn(
          '[Mahoutokoro Achievements] Achievements outside the Academic Record could not be loaded.',
          { semester: number, studentId: master.studentId, message: error && error.message || String(error) }
        );
        return [];
      }
    });
    return found.reduce((all, items) => all.concat(items || []), []);
  }

  async function readSemesterAchievements(sheetName, studentId, bypassCache = false) {
    const normalizedStudentId = normalizeId(studentId);
    if (!normalizedStudentId) return [];

    const semesterNumber = extractSemesterNumber(sheetName);
    const canonicalSheetName = semesterNumber >= 0
      ? `${semesterNumber} A.R.`
      : String(sheetName || '').trim();

    /*
     * The new spreadsheet follows the same official A.R. naming convention,
     * therefore the canonical name is authoritative. If an existing Academic
     * Record already resolved to the canonical spelling, this is one request.
     */
    const candidateNames = Array.from(new Set([
      canonicalSheetName,
      String(sheetName || '').trim()
    ].filter(Boolean)));

    let lastError = null;
    for (const candidate of candidateNames) {
      try {
        const table = await fetchTable({
          spreadsheetId: CONFIG.ACHIEVEMENT_SPREADSHEET_ID,
          sheet: candidate,
          range: 'A:D',
          bypassCache,
          maxAttempts: 2
        });

        const achievements = [];
        (table.display || []).forEach(row => {
          if (!idsMatch(row && row[0], normalizedStudentId)) return;

          const achievement = String(row && row[2] != null ? row[2] : '')
            .normalize('NFKC')
            .replace(/\s+/g, ' ')
            .trim();
          const title = String(row && row[3] != null ? row[3] : '')
            .normalize('NFKC')
            .replace(/\s+/g, ' ')
            .trim();

          if (!achievement && !title) return;

          achievements.push({
            achievement: achievement || '-',
            title: title || '-',
            semester: semesterNumber >= 0
              ? `${semesterNumber} A.R.`
              : (String(sheetName || '').trim() || '-')
          });
        });

        return achievements;
      } catch (error) {
        lastError = error;
      }
    }

    if (lastError) throw lastError;
    return [];
  }

  async function getTranscriptContributionsById(master, academicRecords) {
    const normalizedStudentId = normalizeId(master.studentId);
    if (!normalizedStudentId) return [];

    const table = await fetchTable({
      spreadsheetId: CONFIG.CONTRIBUTION_SPREADSHEET_ID,
      sheet: CONFIG.CONTRIBUTION_SHEET,
      range: 'A:E'
    });

    const semesterMap = buildContributionSemesterNenseiMap(academicRecords);
    /* no record for that semester: 7 Nensei for alumni, otherwise the year the student was in */
    const levelAt = nenseiTimeline(academicRecords, master);
    const yearAt = number => master.isGraduated ? '7 NENSEI' : number == null ? '-' : `${levelAt(number) || '-'} NENSEI`;
    const contributions = [];
    const displayRows = Array.isArray(table.display) ? table.display : [];
    const rawRows = Array.isArray(table.raw) ? table.raw : [];
    const rowCount = Math.max(displayRows.length, rawRows.length);

    /*
     * CONTRIBUTIONS belongs to every Academic Transcript, not only alumni.
     * Match the student ID against both GViz display and raw values so active
     * students are not lost when the public sheet formats/formula-renders the
     * ID differently. Graduation status is deliberately irrelevant here.
     */
    for (let index = 0; index < rowCount; index++) {
      const displayRow = displayRows[index] || [];
      const rawRow = rawRows[index] || [];
      const displayId = displayRow[0];
      const rawId = rawRow[0];

      if (
        !idsMatch(displayId, normalizedStudentId) &&
        !idsMatch(rawId, normalizedStudentId)
      ) {
        continue;
      }

      const officeEvent = String(
        displayRow[2] != null && String(displayRow[2]).trim() !== ''
          ? displayRow[2]
          : (rawRow[2] == null ? '' : rawRow[2])
      )
        .normalize('NFKC')
        .replace(/\s+/g, ' ')
        .trim();
      const contribution = String(
        displayRow[3] != null && String(displayRow[3]).trim() !== ''
          ? displayRow[3]
          : (rawRow[3] == null ? '' : rawRow[3])
      )
        .normalize('NFKC')
        .replace(/\s+/g, ' ')
        .trim();
      const semesterSource = String(
        displayRow[4] != null && String(displayRow[4]).trim() !== ''
          ? displayRow[4]
          : (rawRow[4] == null ? '' : rawRow[4])
      )
        .normalize('NFKC')
        .replace(/\s+/g, ' ')
        .trim();

      if (!officeEvent && !contribution) continue;

      const semesterInfo = parseContributionSemesterExpression(semesterSource);
      contributions.push({
        officeEvent: officeEvent || '-',
        contribution: contribution || '-',
        nensei: formatContributionNensei(semesterInfo, semesterMap, yearAt),
        semester: formatContributionSemester(semesterInfo, semesterSource),
        semesters: semesterInfo.numbers
      });
    }

    return contributions;
  }

  function buildContributionSemesterNenseiMap(records) {
    const map = new Map();
    (Array.isArray(records) ? records : []).forEach(record => {
      if (!record || record.recordType === 'GRADUATED_DEVOTED') return;
      const semesterNumber = extractSemesterNumber(
        record.semesterTitle || record.sheetName || ''
      );
      const nensei = Number(record.nensei) || 0;
      if (semesterNumber < 0 || nensei < 1 || nensei > 7) return;
      map.set(semesterNumber, `${nensei} NENSEI`);
    });
    return map;
  }

  function parseContributionSemesterExpression(value) {
    const source = String(value || '')
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim();
    const numbers = Array.from(source.matchAll(/\d{1,3}/g))
      .map(match => Number(match[0]))
      .filter(number => Number.isInteger(number) && number >= 0);

    const isRange = /[-–—]/.test(source) && numbers.length >= 2;
    const isList = !isRange && /[,，]/.test(source) && numbers.length >= 1;

    if (isRange) {
      const start = numbers[0];
      const end = numbers[1];
      const step = start <= end ? 1 : -1;
      const expanded = [];
      for (let number = start; ; number += step) {
        expanded.push(number);
        if (number === end) break;
      }
      return { type: 'range', numbers: expanded, start, end };
    }

    if (isList) {
      return { type: 'list', numbers };
    }

    return numbers.length
      ? { type: 'single', numbers: [numbers[0]] }
      : { type: 'text', numbers: [] };
  }

  function formatContributionSemester(info, source) {
    const parsed = info || { type: 'text', numbers: [] };
    if (parsed.type === 'range' && parsed.numbers.length) {
      return `${parsed.start} A.R. - ${parsed.end} A.R.`;
    }
    if (parsed.type === 'list' && parsed.numbers.length) {
      return parsed.numbers.map(number => `${number} A.R.`).join(', ');
    }
    if (parsed.type === 'single' && parsed.numbers.length) {
      return `${parsed.numbers[0]} A.R.`;
    }
    return String(source || '').trim() || '-';
  }

  function formatContributionNensei(info, semesterMap, yearAt) {
    const parsed = info || { type: 'text', numbers: [] };
    const map = semesterMap instanceof Map ? semesterMap : new Map();

    if (parsed.type === 'range') {
      const mapped = parsed.numbers
        .map(number => map.get(number) || yearAt(number));
      const unique = mapped.filter((value, index) => index === 0 || value !== mapped[index - 1]);
      return unique.length === 1
        ? unique[0]
        : `${unique[0]} - ${unique[unique.length - 1]}`;
    }

    if (parsed.type === 'list') {
      const mapped = parsed.numbers
        .map(number => map.get(number) || yearAt(number));
      return mapped
        .filter((value, index) => index === 0 || value !== mapped[index - 1])
        .join(', ');
    }

    if (parsed.type === 'single') {
      return map.get(parsed.numbers[0]) || yearAt(parsed.numbers[0]);
    }

    return yearAt(null);
  }

  async function readAcademicSemesterRecord(sheetName, studentId, dormCode, bypassCache = false) {
    /*
     * Semester lama tetap memakai batas A1:AJ1000 agar loading tidak berubah.
     * Semester terbaru (17 A.R. dan sesudahnya) dibaca dari A:AJ tanpa batas
     * baris. Ini menutup kasus ketika blok siswa pada template semester baru
     * berada setelah baris 1000.
     *
     * Untuk semester terbaru, nama tab juga di-resolve terlebih dahulu. Jadi
     * variasi kecil seperti "17 A.R", "17 AR", atau "A.R. 17" tidak membuat
     * semester hilang. Hasil resolve disimpan di memory/localStorage sehingga
     * request tambahan hanya terjadi saat cache belum tersedia/expired.
     */
    const semesterNumber = extractSemesterNumber(sheetName);
    const needsLatestResolver =
      semesterNumber >= Number(CONFIG.ACADEMIC_KNOWN_LATEST_SEMESTER || 0);

    const resolvedSheetName = needsLatestResolver
      ? await resolveAcademicSheetNameForRead(sheetName, bypassCache)
      : sheetName;

    /*
     * Fast path tetap identik dengan versi lama: baca 1000 baris pertama.
     * Hanya bila siswa tidak ditemukan pada semester terbaru, lakukan probe
     * tipis F:F. Jika ID memang ada di luar 1000 baris, barulah A:AJ penuh
     * dimuat. Jadi kasus normal tidak mendapat beban response besar tambahan.
     */
    let table = await fetchTable({
      spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
      sheet: resolvedSheetName,
      range: 'A1:AJ1000',
      bypassCache,
      maxAttempts: 3
    });

    let display = (table.display || []).map(row => padRow(row, 36));
    let raw = (table.raw || []).map(row => padRow(row, 36));

    const collectCandidates = () => {
      const found = [];
      display.forEach((row, index) => {
        const rawId = raw[index] ? raw[index][5] : '';

        if (
          idsMatch(row[5], studentId) ||
          idsMatch(rawId, studentId)
        ) {
          const score = row
            .slice(9, 36)
            .filter(value => String(value == null ? '' : value).trim() !== '')
            .length;

          found.push({ index, score });
        }
      });
      return found;
    };

    let candidates = collectCandidates();

    if (!candidates.length && needsLatestResolver) {
      const idProbe = await fetchTable({
        spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
        sheet: resolvedSheetName,
        range: 'F:F',
        bypassCache,
        maxAttempts: 2
      });

      const existsOutsideFastPath = (idProbe.display || []).some((row, index) => {
        const rawRow = (idProbe.raw || [])[index] || [];
        return idsMatch(row && row[0], studentId) || idsMatch(rawRow[0], studentId);
      });

      if (existsOutsideFastPath) {
        table = await fetchTable({
          spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
          sheet: resolvedSheetName,
          range: 'A:AJ',
          bypassCache,
          maxAttempts: 3
        });

        display = (table.display || []).map(row => padRow(row, 36));
        raw = (table.raw || []).map(row => padRow(row, 36));
        candidates = collectCandidates();
      }
    }

    if (!candidates.length) {
      if (needsLatestResolver && typeof console !== 'undefined' && console.debug) {
        console.debug(
          '[Mahoutokoro Academic] Siswa tidak ditemukan pada sheet semester terbaru.',
          {
            requestedSheetName: sheetName,
            resolvedSheetName,
            studentId,
            rowsScannedFastPath: display.length
          }
        );
      }
      return null;
    }

    candidates.sort((a, b) =>
      (b.score - a.score) ||
      (b.index - a.index)
    );

    const selectedIndex = candidates[0].index;
    const displayRow = display[selectedIndex];
    const rawRow = raw[selectedIndex];
    const detectedNensei = findNenseiForStudentRow(display, raw, selectedIndex);
    const nensei = detectedNensei || detectTaNenseiFromAcademicBlock(display, selectedIndex, semesterNumber);
    const subjects = getAcademicSubjects(
      nensei,
      dormCode,
      displayRow,
      display,
      selectedIndex
    );

    return {
      sourceAvailable: true,
      sourceMessage: '',
      sheetName: resolvedSheetName,
      semesterTitle: `${semesterNumber >= 0 ? semesterNumber : extractSemesterNumber(resolvedSheetName)} A.R.`,
      semesterNumber,
      semesterSortKey: semesterNumber >= 0 ? semesterNumber : 100000,
      sheetIndex: semesterNumber >= 0 ? semesterNumber : 100000,
      nensei,
      nenseiLabel: nensei ? `${nensei} NENSEI` : 'NENSEI NOT DETECTED',
      participation: {
        quidditch: buildParticipation(rawRow, displayRow, 10, false),
        combat: buildParticipation(rawRow, displayRow, 11, nensei === 1),
        quest: buildParticipation(rawRow, displayRow, 12, false),
        shiken: buildParticipation(rawRow, displayRow, 13, false)
      },
      subjects,
      totalGp: cleanAcademicMark(displayRow[7]),
      totalFhp: cleanAcademicMark(displayRow[8]),
      gradeStatus: cleanAcademicText(displayRow[33]),
      rankingResult: cleanAcademicText(displayRow[34]),
      remarks: cleanAcademicText(displayRow[35]),
      averageNumberMark: calculateAcademicAverage(subjects),
      sourceRow: selectedIndex + 1,
      nenseiSource: nensei ? 'SHEET_LABEL' : 'UNRESOLVED',
      _academicContext: {
        rawRow,
        displayRow,
        display,
        selectedIndex,
        dormCode
      }
    };
  }

  function academicResolvedSheetStorageKey() {
    /*
     * FIX: versi cache dinaikkan (v10 -> v11) agar nama tab yang sempat
     * ter-cache secara keliru untuk sebuah semester (mis. 17 A.R.) sebelum
     * perbaikan ini tidak terus dipakai ulang selama TTL lama berjalan.
     * Tanpa ini, revisi kode saja tidak cukup karena browser tetap memakai
     * hasil resolve lama yang salah dari localStorage.
     */
    return `mahoutokoro-ar-resolved-v11-${CONFIG.ACADEMIC_SPREADSHEET_ID}`;
  }

  function loadResolvedAcademicSheetNames() {
    try {
      const stored = JSON.parse(
        localStorage.getItem(academicResolvedSheetStorageKey()) || 'null'
      );
      if (!stored || !stored.names || typeof stored.names !== 'object') return {};
      if (
        !stored.savedAt ||
        Date.now() - Number(stored.savedAt) > CONFIG.ACADEMIC_DISCOVERY_STORAGE_TTL_MS
      ) {
        return {};
      }
      return stored.names;
    } catch (error) {
      return {};
    }
  }

  function saveResolvedAcademicSheetName(number, name) {
    try {
      const existing = loadResolvedAcademicSheetNames();
      existing[String(number)] = String(name || '').trim();
      localStorage.setItem(academicResolvedSheetStorageKey(), JSON.stringify({
        savedAt: Date.now(),
        names: existing
      }));
    } catch (error) {}
  }

  async function resolveAcademicSheetNameForRead(sheetName, bypassCache = false) {
    const semesterNumber = extractSemesterNumber(sheetName);
    if (semesterNumber < 0) return sheetName;

    if (!bypassCache && academicResolvedSheetNames.has(semesterNumber)) {
      return academicResolvedSheetNames.get(semesterNumber);
    }

    if (!bypassCache) {
      const stored = loadResolvedAcademicSheetNames();
      const storedName = String(stored[String(semesterNumber)] || '').trim();
      if (storedName) {
        academicResolvedSheetNames.set(semesterNumber, storedName);
        return storedName;
      }
    }

    const invalidFingerprint = await getInvalidAcademicProbeFingerprint();
    const candidates = Array.from(new Set([
      String(sheetName || '').trim(),
      ...buildAcademicSheetNameCandidates(semesterNumber)
    ].filter(Boolean)));

    for (const candidate of candidates) {
      try {
        const table = await fetchTable({
          spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
          sheet: candidate,
          range: CONFIG.ACADEMIC_PROBE_RANGE,
          bypassCache: true,
          maxAttempts: 2
        });

        const fingerprint = buildAcademicTableFingerprint(table);
        if (!fingerprint) continue;

        /*
         * Google GViz kadang mengembalikan tab pertama ketika nama sheet tidak
         * ada. Fingerprint dari request sheet palsu dipakai untuk menolak
         * fallback tersebut. Tidak ada syarat header akademik di sini agar
         * template 17 A.R. yang strukturnya berubah tetap dianggap valid.
         */
        if (invalidFingerprint && fingerprint === invalidFingerprint) continue;

        academicResolvedSheetNames.set(semesterNumber, candidate);
        saveResolvedAcademicSheetName(semesterNumber, candidate);
        return candidate;
      } catch (error) {}
    }

    /*
     * Seluruh kandidat literal gagal. Sebelum menyerah, cocokkan nomor
     * semester terhadap judul tab ASLI dari worksheets feed publik. Ini
     * hanya berjalan pada jalur kegagalan (bukan jalur normal), jadi
     * semester yang kandidatnya sudah cocok tidak terkena request tambahan
     * dan loading tidak melambat.
     */
    try {
      const feedTitles = await getAcademicSheetTitlesFromFeed();
      const matchedTitle = feedTitles.find(
        title => extractSemesterNumber(title) === semesterNumber
      );

      if (matchedTitle) {
        const table = await fetchTable({
          spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
          sheet: matchedTitle,
          range: CONFIG.ACADEMIC_PROBE_RANGE,
          bypassCache: true,
          maxAttempts: 2
        });

        const fingerprint = buildAcademicTableFingerprint(table);
        if (fingerprint && !(invalidFingerprint && fingerprint === invalidFingerprint)) {
          academicResolvedSheetNames.set(semesterNumber, matchedTitle);
          saveResolvedAcademicSheetName(semesterNumber, matchedTitle);
          return matchedTitle;
        }
      }
    } catch (error) {}

    /*
     * Fallback terakhir tetap mencoba nama yang diberikan. Ini menjaga
     * kompatibilitas bila endpoint kontrol GViz sedang gagal sementara.
     */
    if (typeof console !== 'undefined' && console.warn) {
      console.warn(
        '[Mahoutokoro Academic] Nama tab semester tidak dapat diverifikasi ' +
        'melalui kandidat nama maupun worksheets feed. Memakai nama asli apa adanya.',
        { sheetName, semesterNumber }
      );
    }
    return sheetName;
  }


async function discoverAcademicSheets(forceRefresh = false) {
  const now = Date.now();

  if (
    !forceRefresh &&
    academicSheetPromise &&
    now - academicSheetPromiseAt < CONFIG.ACADEMIC_DISCOVERY_REFRESH_MS
  ) {
    return academicSheetPromise;
  }

  academicSheetPromiseAt = now;

  academicSheetPromise = (async () => {
    const storageKey =
      `mahoutokoro-ar-sheets-v12-open-ended-${CONFIG.ACADEMIC_SPREADSHEET_ID}`;

    const configured = CONFIG.ACADEMIC_SHEET_NAMES
      .map(name => String(name || '').trim())
      .filter(Boolean);

    let storedNames = [];
    let storedSavedAt = 0;

    if (configured.length) {
      storedNames = configured.slice();
    } else {
      try {
        const stored = JSON.parse(localStorage.getItem(storageKey) || 'null');
        if (stored && Array.isArray(stored.names)) {
          storedNames = stored.names;
          storedSavedAt = Number(stored.savedAt) || 0;
        }
      } catch (error) {}
    }

    const foundByNumber = new Map();

    /*
     * Pertahankan nama tab yang pernah berhasil ditemukan. Ini penting bila
     * ada semester lama yang memakai variasi penulisan nama A.R.
     */
    storedNames.forEach(sheetName => {
      const number = extractSemesterNumber(sheetName);
      if (
        number >= CONFIG.ACADEMIC_PROBE_START &&
        number <= CONFIG.ACADEMIC_PROBE_MAX
      ) {
        foundByNumber.set(number, String(sheetName).trim());
      }
    });

    /*
     * FIX UTAMA:
     * 1..ACADEMIC_KNOWN_LATEST_SEMESTER selalu dimasukkan sebagai timeline
     * kanonis. Jadi 17 A.R. tidak bisa lagi hilang hanya karena probe 17 gagal.
     * Nama yang pernah tersimpan tetap menang atas nama kanonis agar variasi
     * nama sheet lama tidak diubah.
     */
    const knownEnd = Math.min(
      CONFIG.ACADEMIC_PROBE_MAX,
      Math.max(
        CONFIG.ACADEMIC_PROBE_START,
        Number(CONFIG.ACADEMIC_KNOWN_LATEST_SEMESTER) || 0
      )
    );

    for (let number = CONFIG.ACADEMIC_PROBE_START; number <= knownEnd; number++) {
      if (!foundByNumber.has(number)) {
        foundByNumber.set(number, `${number} A.R.`);
      }
    }

    const buildOutput = () => Array.from(foundByNumber.values())
      .filter(Boolean)
      .sort(compareAcademicSheetNames);

    /*
     * Discovery sheet baru tidak perlu dijalankan pada setiap pencarian siswa.
     * Selama cache discovery masih segar, langsung pakai baseline + hasil scan
     * sebelumnya. Academic record per siswa tetap dibaca dari sheet sumber.
     */
    const discoveryCacheIsFresh =
      !forceRefresh &&
      !configured.length &&
      storedSavedAt > 0 &&
      now - storedSavedAt < CONFIG.ACADEMIC_DISCOVERY_STORAGE_TTL_MS;

    if (discoveryCacheIsFresh) {
      return buildOutput();
    }

    /*
     * V175 — cari semester baru mulai dari nomor setelah yang terakhir
     * diketahui, dan terus maju selama tab berikutnya masih ada. Berhenti
     * hanya setelah beberapa nomor berurutan memang tidak ada, jadi jumlah
     * semester tidak dibatasi. Beberapa nomor diperiksa sekaligus supaya
     * pengunjung baru tidak menunggu lebih lama saat semester makin banyak.
     *
     * Untuk tab yang belum ada, Google mengirim isi tab paling depan
     * ("TABULASI NILAI AKHIR", template kosong berbentuk sheet nilai).
     * Sidik jari template itu yang menandai akhir pencarian.
     */
    let invalidFingerprint = await getInvalidAcademicProbeFingerprint();
    if (!invalidFingerprint) {
      academicInvalidFingerprintPromise = null;
      invalidFingerprint = await getInvalidAcademicProbeFingerprint();
    }

    const missLimit = Math.max(1, Number(CONFIG.ACADEMIC_TAIL_MISS_LIMIT) || 1);
    const probed = new Map();
    const unreadable = [];
    let next = Math.max(0, ...foundByNumber.keys()) + 1;
    let consecutiveMisses = 0;
    let windowSize = Math.max(2, missLimit);

    /* Bila sidik jari template gagal dimuat, isi yang sama persis pada
       beberapa nomor berarti template itu, bukan semester. */
    const isRepeated = fingerprint => !invalidFingerprint &&
      Array.from(probed.values()).filter(value => value === fingerprint).length > 1;

    while (consecutiveMisses < missLimit && next <= CONFIG.ACADEMIC_PROBE_MAX) {
      const numbers = [];
      while (numbers.length < windowSize && next <= CONFIG.ACADEMIC_PROBE_MAX) numbers.push(next++);

      const probes = await mapLimit(numbers, 4, async number => {
        const name = `${number} A.R.`;
        const first = await probeAcademicSheet(name, invalidFingerprint, false);
        if (!first || !first.failed) return first;
        await delayService(400);
        return probeAcademicSheet(name, invalidFingerprint, false);
      });
      numbers.forEach((number, index) => {
        const probe = probes[index];
        if (probe && !probe.failed) probed.set(number, probe.fingerprint);
      });

      for (let index = 0; index < numbers.length && consecutiveMisses < missLimit; index++) {
        const probe = probes[index];
        if (probe && !probe.failed && !isRepeated(probe.fingerprint)) {
          foundByNumber.set(numbers[index], probe.name);
          consecutiveMisses = 0;
        } else {
          if (probe && probe.failed) unreadable.push(numbers[index]);
          consecutiveMisses++;
        }
      }
      windowSize = 4;
    }

    probed.forEach((fingerprint, number) => {
      if (isRepeated(fingerprint)) foundByNumber.delete(number);
      else if (foundByNumber.has(number)) academicResolvedSheetNames.set(number, foundByNumber.get(number));
    });

    /* Tab yang gagal dibaca tetapi diikuti semester lain pasti ada. */
    const latestFound = Math.max(0, ...foundByNumber.keys());
    unreadable.forEach(number => {
      if (number < latestFound) foundByNumber.set(number, `${number} A.R.`);
    });

    const output = buildOutput();

    if (!configured.length) {
      try {
        localStorage.setItem(storageKey, JSON.stringify({
          names: output,
          /* gangguan jaringan: cari lagi pada kunjungan berikutnya */
          savedAt: unreadable.length ? 0 : Date.now()
        }));
      } catch (error) {}
    }

    return output;
  })();

  return academicSheetPromise;
}

  function buildAcademicSheetNameCandidates(number) {
    return Array.from(new Set([
      `${number} A.R.`,
      `${number} A.R`,
      `${number} AR`,
      `A.R. ${number}`,
      `${number}  A.R.`,
      `${number} A. R.`,
      `A.R ${number}`
    ]));
  }

  let academicFeedTitlesPromise = null;
  let academicFeedTitlesAt = 0;

  /*
   * FALLBACK TERAKHIR untuk resolusi nama tab semester terbaru (lihat
   * resolveAcademicSheetNameForRead). GViz tidak menyediakan daftar nama
   * tab, sehingga semester yang tidak cocok dengan satupun kandidat di atas
   * (misalnya karena spasi/tanda baca pada nama tab asli berbeda dari yang
   * diperkirakan) akan selalu gagal walau kandidatnya sudah diperluas.
   *
   * Endpoint worksheets feed publik Google Sheets mengembalikan judul tab
   * yang sebenarnya apa adanya, tanpa perlu menebak formatnya. Endpoint ini
   * HANYA dipanggil ketika seluruh kandidat literal sudah gagal, jadi jalur
   * normal (semester yang namanya sudah sesuai kandidat) tidak mendapat
   * request tambahan dan loading tidak melambat.
   */
  async function getAcademicSheetTitlesFromFeed(bypassCache = false) {
    const now = Date.now();
    if (
      !bypassCache &&
      academicFeedTitlesPromise &&
      now - academicFeedTitlesAt < CONFIG.ACADEMIC_DISCOVERY_STORAGE_TTL_MS
    ) {
      return academicFeedTitlesPromise;
    }

    academicFeedTitlesAt = now;
    academicFeedTitlesPromise = (async () => {
      try {
        const url = `https://spreadsheets.google.com/feeds/worksheets/${encodeURIComponent(CONFIG.ACADEMIC_SPREADSHEET_ID)}/public/basic?alt=json`;
        const response = await fetch(url, { cache: 'no-store', mode: 'cors' });
        if (!response.ok) return [];

        const payload = await response.json();
        const entries = payload && payload.feed && Array.isArray(payload.feed.entry)
          ? payload.feed.entry
          : [];

        return entries
          .map(entry => String((entry && entry.title && entry.title.$t) || '').trim())
          .filter(Boolean);
      } catch (error) {
        return [];
      }
    })();

    return academicFeedTitlesPromise;
  }

  async function getInvalidAcademicProbeFingerprint() {
    const now = Date.now();
    if (
      academicInvalidFingerprintPromise &&
      now - academicInvalidFingerprintAt < CONFIG.ACADEMIC_DISCOVERY_STORAGE_TTL_MS
    ) {
      return academicInvalidFingerprintPromise;
    }

    academicInvalidFingerprintAt = now;
    academicInvalidFingerprintPromise = (async () => {
      try {
        const table = await fetchTable({
          spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
          sheet: '__MAHOUTOKORO_AR_SHEET_MUST_NOT_EXIST__',
          range: CONFIG.ACADEMIC_PROBE_RANGE,
          bypassCache: true,
          maxAttempts: 2
        });

        /*
         * Jangan mensyaratkan struktur Academic Record. Yang dibutuhkan di
         * sini hanyalah fingerprint fallback tab yang dikembalikan GViz saat
         * nama sheet salah. Dengan begitu resolver semester terbaru tetap
         * bekerja walaupun template A.R. baru memiliki header berbeda.
         */
        return buildAcademicTableFingerprint(table) || '';
      } catch (error) {
        return '';
      }
    })();

    return academicInvalidFingerprintPromise;
  }


  async function probeAcademicSheet(
    sheetName,
    invalidFingerprint = '',
    allowFallbackFingerprint = false
  ) {
    try {
      const table = await fetchTable({
        spreadsheetId: CONFIG.ACADEMIC_SPREADSHEET_ID,
        sheet: sheetName,
        range: CONFIG.ACADEMIC_PROBE_RANGE,
        bypassCache: true,
        maxAttempts: 2
      });

      if (!isAcademicSheetTable(table)) return null;

      const fingerprint = buildAcademicTableFingerprint(table);

      /*
       * Nama sheet yang tidak valid kadang dikembalikan GViz sebagai tab
       * pertama. Fingerprint kontrol menolak fallback itu sehingga tail-scan
       * tidak menciptakan semester palsu.
       */
      if (!fingerprint) return null;
      if (
        !allowFallbackFingerprint &&
        invalidFingerprint &&
        fingerprint === invalidFingerprint
      ) {
        return null;
      }

      return {
        name: sheetName,
        fingerprint
      };
    } catch (error) {
      return { failed: true };
    }
  }

  function isAcademicSheetTable(table) {
    const rows = Array.isArray(table && table.display)
      ? table.display.map(row => padRow(row, 36))
      : [];

    if (!rows.length) return false;

    const headerText = rows
      .slice(0, 160)
      .map(row => row.join(' '))
      .join(' ')
      .normalize('NFKC')
      .toUpperCase()
      .replace(/\s+/g, ' ');

    const hasAcademicHeader = [
      'NENSEI',
      'HISTORY OF JAPANESE MAGIC',
      'MAGIC OF THE FIVE GREAT ELEMENTS',
      'ART OF INCANTATIONS',
      'QUIDDITCH',
      'SHIKEN',
      'CLASS (60%)',
      'RAW EXAM MARK',
      'EXAM MARK (40%)',
      'GRADE STATUS',
      'RANKING'
    ].some(marker => headerText.includes(marker));

    const hasStudentId = rows.some(row => isLikelyStudentId(row[5]));

    /*
     * Template semester yang belum berisi siswa tetap diterima selama header
     * akademiknya ada. Sheet biasa tanpa struktur A.R. ditolak.
     */
    const hasAcademicStudentData = rows.some(row =>
      isLikelyStudentId(row[5]) &&
      row.slice(7, 36).some(value => String(value == null ? '' : value).trim() !== '')
    );

    return hasAcademicHeader || hasAcademicStudentData || (
      hasStudentId &&
      /(?:NAK|CLASS \(60%\)|RAW EXAM MARK|EXAM MARK \(40%\)|KANJI|NUMBER MARK|TOTAL GP|TOTAL FHP)/.test(headerText)
    );
  }

  function buildAcademicTableFingerprint(table) {
    const rows = table && Array.isArray(table.display) ? table.display : [];
    const cols = table && Array.isArray(table.cols) ? table.cols : [];
    const source = JSON.stringify({
      cols: cols.map(col => ({
        id: String(col && col.id || ''),
        label: String(col && col.label || ''),
        type: String(col && col.type || '')
      })),
      rows: rows.map(row =>
        padRow(row, 36).map(value => String(value == null ? '' : value).trim())
      ),
      sig: String(table && table.gvizSig || '')
    });

    if (!rows.length) return '';

    let hash = 2166136261;
    for (let index = 0; index < source.length; index++) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }

    return `fnv:${(hash >>> 0).toString(16)}`;
  }

  function compareAcademicSheetNames(a, b) {
    const an = extractSemesterNumber(a);
    const bn = extractSemesterNumber(b);
    return (an >= 0 ? an : 100000) - (bn >= 0 ? bn : 100000) ||
      String(a).localeCompare(String(b));
  }

  function sortAcademicOldest(a, b) {
    return (a.semesterSortKey - b.semesterSortKey) ||
      ((a.sheetIndex || 0) - (b.sheetIndex || 0));
  }

  function sortAcademicNewest(a, b) {
    return sortAcademicOldest(b, a);
  }

  function resolveMissingAcademicNensei(records, dormCode, currentGrade) {
    const chronological = (records || [])
      .filter(Boolean)
      .slice()
      .sort(sortAcademicOldest);

    if (!chronological.length) return;

    const validLevel = value => {
      const level = Number(value);
      return Number.isInteger(level) && level >= 1 && level <= 7;
    };

    const clampLevel = value => Math.max(1, Math.min(7, Math.round(Number(value) || 1)));

    const statusTransition = value => {
      const text = String(value || '')
        .normalize('NFKC')
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .trim();

      if (/\bPROMOTED\b|\bNAIK\b|LULUS KE TINGKAT/i.test(text)) return 1;
      if (/\bRETAINED\b|TIDAK NAIK|TINGGAL KELAS/i.test(text)) return 0;
      return null;
    };

    const applyLevel = (record, level, source) => {
      if (!record || !validLevel(level)) return false;

      record.nensei = Number(level);
      record.nenseiLabel = `${Number(level)} NENSEI`;
      record.nenseiSource = source || 'TIMELINE_INFERENCE';

      const context = record._academicContext;
      if (context) {
        record.participation = {
          quidditch: buildParticipation(context.rawRow, context.displayRow, 10, false),
          combat: buildParticipation(context.rawRow, context.displayRow, 11, Number(level) === 1),
          quest: buildParticipation(context.rawRow, context.displayRow, 12, false),
          shiken: buildParticipation(context.rawRow, context.displayRow, 13, false)
        };

        record.subjects = getAcademicSubjects(
          Number(level),
          context.dormCode || dormCode || '',
          context.displayRow,
          context.display,
          context.selectedIndex
        );
        record.averageNumberMark = calculateAcademicAverage(record.subjects);
      }

      return true;
    };

    /*
     * Current Grade is used only as a final timeline anchor. Existing Nensei
     * labels read directly from an A.R. sheet always remain authoritative.
     */
    const masterLevel = extractMasterGradeNensei(currentGrade || '');
    const latestRecord = chronological[chronological.length - 1];
    if (masterLevel && latestRecord && !validLevel(latestRecord.nensei)) {
      const latestTransition = statusTransition(latestRecord.gradeStatus);
      const anchoredLevel = latestTransition === 1
        ? masterLevel - 1
        : masterLevel;
      if (validLevel(anchoredLevel)) {
        applyLevel(latestRecord, anchoredLevel, 'MASTER_CURRENT_GRADE_ANCHOR');
      }
    }

    /* Strong inference: only use explicit PROMOTED / RETAINED transitions. */
    for (let pass = 0; pass < chronological.length + 2; pass++) {
      let changed = false;

      for (let index = 0; index < chronological.length; index++) {
        const record = chronological[index];
        if (validLevel(record.nensei)) continue;

        const candidates = [];

        for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
          const previous = chronological[previousIndex];
          if (!validLevel(previous.nensei)) continue;

          let level = Number(previous.nensei);
          let strong = true;
          for (let step = previousIndex; step < index; step++) {
            const transition = statusTransition(chronological[step].gradeStatus);
            if (transition === null) {
              strong = false;
              break;
            }
            level += transition;
          }

          if (strong && validLevel(level)) {
            candidates.push({ level, source: 'TIMELINE_FROM_PREVIOUS' });
          }
          break;
        }

        for (let nextIndex = index + 1; nextIndex < chronological.length; nextIndex++) {
          const next = chronological[nextIndex];
          if (!validLevel(next.nensei)) continue;

          let level = Number(next.nensei);
          let strong = true;
          for (let step = nextIndex - 1; step >= index; step--) {
            const transition = statusTransition(chronological[step].gradeStatus);
            if (transition === null) {
              strong = false;
              break;
            }
            level -= transition;
          }

          if (strong && validLevel(level)) {
            candidates.push({ level, source: 'TIMELINE_FROM_NEXT' });
          }
          break;
        }

        if (!candidates.length) continue;
        const uniqueLevels = Array.from(new Set(candidates.map(item => item.level)));
        if (uniqueLevels.length !== 1) continue;

        const source = candidates.length > 1
          ? 'TIMELINE_CONFIRMED_BOTH_DIRECTIONS'
          : candidates[0].source;
        if (applyLevel(record, uniqueLevels[0], source)) changed = true;
      }

      if (!changed) break;
    }

    /*
     * Coverage pass. Some historical sheets do not expose the merged Nensei
     * label through GViz and also have an empty/unrecognised status. Use the
     * nearest verified timeline anchors so no detected semester is left with
     * “NENSEI NOT DETECTED”. This pass never overwrites a verified level.
     */
    for (let index = 0; index < chronological.length; index++) {
      const record = chronological[index];
      if (validLevel(record.nensei)) continue;

      let previousIndex = -1;
      let nextIndex = -1;
      for (let cursor = index - 1; cursor >= 0; cursor--) {
        if (validLevel(chronological[cursor].nensei)) {
          previousIndex = cursor;
          break;
        }
      }
      for (let cursor = index + 1; cursor < chronological.length; cursor++) {
        if (validLevel(chronological[cursor].nensei)) {
          nextIndex = cursor;
          break;
        }
      }

      let inferred = 0;
      let source = 'TIMELINE_FINAL_COVERAGE';

      if (previousIndex >= 0 && nextIndex >= 0) {
        const previousLevel = Number(chronological[previousIndex].nensei);
        const nextLevel = Number(chronological[nextIndex].nensei);
        const distance = nextIndex - previousIndex;
        const offset = index - previousIndex;

        if (previousLevel === nextLevel) {
          inferred = previousLevel;
          source = 'TIMELINE_BETWEEN_EQUAL_LEVELS';
        } else {
          const levelDifference = nextLevel - previousLevel;
          inferred = clampLevel(
            previousLevel + Math.round((levelDifference * offset) / Math.max(1, distance))
          );
          inferred = Math.max(previousLevel, Math.min(nextLevel, inferred));
          source = 'TIMELINE_INTERPOLATED_ANCHORS';
        }
      } else if (nextIndex >= 0) {
        let level = Number(chronological[nextIndex].nensei);
        for (let step = nextIndex - 1; step >= index; step--) {
          const transition = statusTransition(chronological[step].gradeStatus);
          level -= transition === 0 ? 0 : 1;
        }
        inferred = clampLevel(level);
        source = 'TIMELINE_BACKFILLED_FROM_NEXT_ANCHOR';
      } else if (previousIndex >= 0) {
        let level = Number(chronological[previousIndex].nensei);
        for (let step = previousIndex; step < index; step++) {
          const transition = statusTransition(chronological[step].gradeStatus);
          level += transition === 0 ? 0 : 1;
        }
        inferred = clampLevel(level);
        source = 'TIMELINE_FORWARDFILLED_FROM_PREVIOUS_ANCHOR';
      } else if (masterLevel) {
        const distanceFromLatest = chronological.length - 1 - index;
        inferred = clampLevel(masterLevel - distanceFromLatest);
        source = 'MASTER_GRADE_TIMELINE_COVERAGE';
      }

      if (validLevel(inferred)) applyLevel(record, inferred, source);
    }

    /* Absolute last fallback: preserve every semester card with a valid label. */
    const fallbackLevel = masterLevel || 1;
    chronological.forEach(record => {
      if (!validLevel(record.nensei)) {
        applyLevel(record, clampLevel(fallbackLevel), 'FINAL_NENSEI_COVERAGE');
      }
    });

    /*
     * Retained continuity: a student who is retained resumes the following
     * semester in the same Nensei. The newer semester is authoritative, so
     * walk backwards and copy its Nensei to the retained semester. This pass
     * intentionally runs after all other coverage logic and also rebuilds the
     * subject columns through applyLevel(), preventing transcript subjects
     * from being read with the wrong Nensei layout.
     */
    for (let index = chronological.length - 2; index >= 0; index--) {
      const retainedSemester = chronological[index];
      const newerSemester = chronological[index + 1];
      if (
        statusTransition(retainedSemester && retainedSemester.gradeStatus) === 0 &&
        newerSemester &&
        validLevel(newerSemester.nensei)
      ) {
        applyLevel(
          retainedSemester,
          Number(newerSemester.nensei),
          'RETAINED_RESUME_FROM_NEWER_SEMESTER'
        );
      }
    }
  }

  function findNenseiForStudentRow(display, raw, studentRowIndex) {
    /*
     * Sebagian template semester menyimpan label Nensei sebagai teks format,
     * hasil formula, tulisan Jepang, atau pada merged cell. Karena itu deteksi
     * membaca nilai display + raw dan tidak bergantung pada satu pola saja.
     */
    const rowCount = Math.max(
      Array.isArray(display) ? display.length : 0,
      Array.isArray(raw) ? raw.length : 0
    );

    const detectedRows = [];

    for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
      const displayText = (display[rowIndex] || [])
        .map(value => String(value == null ? '' : value).trim())
        .filter(Boolean)
        .join(' ');

      const rawText = (raw && raw[rowIndex] ? raw[rowIndex] : [])
        .map(value => String(value == null ? '' : value).trim())
        .filter(Boolean)
        .join(' ');

      const level = extractNenseiFromText(`${displayText} ${rawText}`);
      if (level) detectedRows.push({ rowIndex, level });
    }

    if (!detectedRows.length) {
      /*
       * Beberapa desain memisahkan angka dan kata NENSEI pada dua baris
       * berbeda. Gabungkan jendela tiga baris agar format tersebut terbaca.
       */
      for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
        const windowValues = [];
        for (
          let nearby = Math.max(0, rowIndex - 1);
          nearby <= Math.min(rowCount - 1, rowIndex + 1);
          nearby++
        ) {
          windowValues.push(...(display[nearby] || []));
          windowValues.push(...(raw && raw[nearby] ? raw[nearby] : []));
        }

        const windowText = windowValues
          .map(value => String(value == null ? '' : value).trim())
          .filter(Boolean)
          .join(' ');

        if (!/(?:NENSEI|NEN\s*SEI|GRADE|YEAR|LEVEL|TINGKAT|KELAS|年|学年)/i.test(windowText)) {
          continue;
        }

        const level = extractNenseiFromText(windowText);
        if (level) detectedRows.push({ rowIndex, level });
      }
    }

    if (!detectedRows.length) return 0;

    /*
     * Prioritaskan label terakhir yang berada di atas baris siswa. Ini sesuai
     * struktur blok A.R. dan mencegah label blok Nensei berikutnya terbaca.
     */
    const above = detectedRows
      .filter(item => item.rowIndex <= studentRowIndex)
      .sort((a, b) => b.rowIndex - a.rowIndex);

    if (above.length) return above[0].level;

    /*
     * Fallback untuk template yang menaruh judul blok pada merged cell tepat
     * setelah baris pertama. Hanya izinkan jarak dekat agar tidak mengambil
     * Nensei milik blok berikutnya.
     */
    const below = detectedRows
      .filter(item => item.rowIndex > studentRowIndex)
      .sort((a, b) => a.rowIndex - b.rowIndex);

    if (below.length && below[0].rowIndex - studentRowIndex <= 8) {
      return below[0].level;
    }

    return detectedRows.length === 1 ? detectedRows[0].level : 0;
  }


function detectTaNenseiFromAcademicBlock(displayValues, studentRowIndex, semesterNumber) {
  /*
   * TA is a 7 NENSEI-only layout. The old fallback scanned a wide block for
   * the isolated token "TA", so an unrelated cell in early semesters could
   * incorrectly turn 4 A.R. into a Tugas Akhir record. 7 NENSEI normally
   * begins at 13 A.R.; explicit Nensei labels remain authoritative above.
   */
  const termNumber = Number(semesterNumber);
  if (Number.isFinite(termNumber) && termNumber >= 0 && termNumber < 13) return 0;

  const firstRow = Math.max(0, studentRowIndex - 14);
  let exactTaToken = false;
  let supportingTaHeader = false;

  for (let rowIndex = studentRowIndex; rowIndex >= firstRow; rowIndex--) {
    const cells = (displayValues[rowIndex] || [])
      .map(value => String(value == null ? '' : value).trim())
      .filter(Boolean);

    for (const cellValue of cells) {
      const text = cellValue
        .normalize('NFKC')
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!text) continue;
      if (/(?:^| )TUGAS AKHIR(?: |$)|(?:^| )FINAL PROJECT(?: |$)|(?:^| )THESIS(?: |$)/.test(text)) {
        return 7;
      }
      if (text === 'TA' || text === 'T A') exactTaToken = true;
      if (/(?:PROJECT|THESIS|KORON|SCORE|TITLE|SUBJECT|JUDUL|NILAI)/.test(text)) {
        supportingTaHeader = true;
      }
    }
  }

  return exactTaToken && supportingTaHeader ? 7 : 0;
}

  function buildNenseiByRow(display, raw = []) {
    const result = [];
    let currentLevel = 0;
    const rowCount = Math.max(
      Array.isArray(display) ? display.length : 0,
      Array.isArray(raw) ? raw.length : 0
    );

    for (let index = 0; index < rowCount; index++) {
      const rowText = [
        ...(display[index] || []),
        ...(raw[index] || [])
      ]
        .map(value => String(value == null ? '' : value).trim())
        .filter(Boolean)
        .join(' ');

      const detected = extractNenseiFromText(rowText);
      if (detected) currentLevel = detected;
      result[index] = currentLevel;
    }

    return result;
  }

  function extractNenseiFromText(value) {
    const text = String(value || '')
      .normalize('NFKC')
      .toUpperCase()
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/[＿_／/\\|()[\]{}]/g, ' ')
      .replace(/[.:：;；,，・•·–—−-]+/g, ' ')
      .replace(/NEN\s*SEI/g, 'NENSEI')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) return 0;

    const arabicPatterns = [
      /(?:^|[^0-9])([1-7])\s*(?:ST|ND|RD|TH)?\s*NENSEI(?:$|[^A-Z])/i,
      /NENSEI\s*([1-7])\s*(?:ST|ND|RD|TH)?(?:$|[^0-9])/i,
      /(?:^|[^0-9])([1-7])\s*(?:ST|ND|RD|TH)?\s*(?:GRADE|YEAR|LEVEL|TINGKAT|KELAS)(?:$|[^A-Z])/i,
      /(?:GRADE|YEAR|LEVEL|TINGKAT|KELAS)\s*([1-7])\s*(?:ST|ND|RD|TH)?(?:$|[^0-9])/i,
      /(?:^|[^0-9])([1-7])\s*(?:年\s*生?|学年)(?:$|[^0-9])/i,
      /第\s*([1-7])\s*(?:年\s*生?|学年)/i
    ];

    for (const pattern of arabicPatterns) {
      const match = text.match(pattern);
      if (match) return Number(match[1]);
    }

    const romanMap = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7 };
    const romanPatterns = [
      /(?:^|[^A-Z])(VII|VI|IV|V|III|II|I)\s*NENSEI(?:$|[^A-Z])/i,
      /NENSEI\s*(VII|VI|IV|V|III|II|I)(?:$|[^A-Z])/i,
      /(?:^|[^A-Z])(VII|VI|IV|V|III|II|I)\s*(?:GRADE|YEAR|LEVEL)(?:$|[^A-Z])/i,
      /(?:GRADE|YEAR|LEVEL)\s*(VII|VI|IV|V|III|II|I)(?:$|[^A-Z])/i
    ];

    for (const pattern of romanPatterns) {
      const match = text.match(pattern);
      if (match) return romanMap[match[1].toUpperCase()] || 0;
    }

    const wordMap = {
      FIRST: 1,
      SECOND: 2,
      THIRD: 3,
      FOURTH: 4,
      FIFTH: 5,
      SIXTH: 6,
      SEVENTH: 7,
      ICHI: 1,
      NI: 2,
      SAN: 3,
      YON: 4,
      SHI: 4,
      GO: 5,
      ROKU: 6,
      NANA: 7,
      SHICHI: 7
    };

    const wordPattern = Object.keys(wordMap).join('|');
    const wordMatch = text.match(
      new RegExp(`(?:^|[^A-Z])(${wordPattern})\\s*NENSEI(?:$|[^A-Z])`, 'i')
    ) || text.match(
      new RegExp(`NENSEI\\s*(${wordPattern})(?:$|[^A-Z])`, 'i')
    );

    if (wordMatch) return wordMap[wordMatch[1].toUpperCase()] || 0;

    const kanjiMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 };
    const kanjiMatch = text.match(/([一二三四五六七])\s*年\s*生?/);
    if (kanjiMatch) return kanjiMap[kanjiMatch[1]] || 0;

    return 0;
  }

  function buildParticipation(rawRow, displayRow, column, notEligible) {
    if (notEligible) {
      return {
        code: 'NOT_ELIGIBLE',
        label: 'NOT ELIGIBLE',
        participated: false,
        eligible: false
      };
    }
    const checked = checkboxIsChecked(rawRow[column - 1], displayRow[column - 1]);
    return {
      code: checked ? 'PARTICIPATED' : 'NOT_PARTICIPATED',
      label: checked ? 'PARTICIPATED' : 'NOT PARTICIPATED',
      participated: checked,
      eligible: true
    };
  }

  function checkboxIsChecked(rawValue, displayValue) {
    if (rawValue === true) return true;
    if (rawValue === false || rawValue === '' || rawValue == null) return false;
    const text = String(displayValue !== '' ? displayValue : rawValue)
      .normalize('NFKC')
      .trim()
      .toUpperCase();
    return ['TRUE', 'YES', 'Y', 'CHECKED', '✓', '✔', '1'].includes(text);
  }

  function getAcademicSubjects(nensei, dormCode, displayRow, displayValues, studentRowIndex) {
    if (Number(nensei) === 7) {
      return [buildTaAcademicSubject(displayRow, displayValues, studentRowIndex)];
    }

    const subjects = [];
    const firstName = detectSubjectNameFromHeaders(
      displayValues, studentRowIndex, 14, 18, ['History of Japanese Magic']
    ) || 'History of Japanese Magic';
    subjects.push(buildAcademicSubject(firstName, displayRow, {
      nak: 14, rawExam: 15, shiken: 16, number: 17, kanji: 18
    }));

    const secondFallback = nensei > 0 && nensei <= 2
      ? 'Magic of The Five Great Elements'
      : 'Art of Incantations';
    const secondName = detectSubjectNameFromHeaders(
      displayValues,
      studentRowIndex,
      19,
      23,
      ['Magic of The Five Great Elements', 'Art of Incantations']
    ) || secondFallback;
    subjects.push(buildAcademicSubject(secondName, displayRow, {
      nak: 19, rawExam: 20, shiken: 21, number: 22, kanji: 23
    }));

    if (nensei >= 3 || hasAcademicValues(displayRow, 24, 33)) {
      const dormSubjects = getDormAcademicSubjects(nensei, dormCode);
      const thirdName = detectSubjectNameFromHeaders(
        displayValues,
        studentRowIndex,
        24,
        28,
        [
          'Warrior Survival Arts',
          'Celestial Magic: Navigating Destiny',
          'Navigating Destiny',
          'Magitech Creation',
          'Dark Sorcery Studies'
        ]
      ) || dormSubjects[0] || 'Dormitory Subject I';

      const fourthName = detectSubjectNameFromHeaders(
        displayValues,
        studentRowIndex,
        29,
        33,
        [
          'Yokaiology',
          'Alchemy Revolution: New Era Insights',
          'Alchemy Revolution',
          'Dark Energy Manipulation'
        ]
      ) || dormSubjects[1] || 'Dormitory Subject II';

      const third = buildAcademicSubject(thirdName, displayRow, {
        nak: 24, rawExam: 25, shiken: 26, number: 27, kanji: 28
      });
      const fourth = buildAcademicSubject(fourthName, displayRow, {
        nak: 29, rawExam: 30, shiken: 31, number: 32, kanji: 33
      });
      if (academicSubjectHasData(third) || nensei >= 3) subjects.push(third);
      if (academicSubjectHasData(fourth) || nensei >= 3) subjects.push(fourth);
    }

    return subjects;
  }

  function buildTaAcademicSubject(displayRow, displayValues, studentRowIndex) {
    const groups = [
      { nak: 14, rawExam: 15, shiken: 16, number: 17, kanji: 18 },
      { nak: 19, rawExam: 20, shiken: 21, number: 22, kanji: 23 },
      { nak: 24, rawExam: 25, shiken: 26, number: 27, kanji: 28 },
      { nak: 29, rawExam: 30, shiken: 31, number: 32, kanji: 33 }
    ];

    let selected = null;
    let selectedScore = -1;

    groups.forEach(columns => {
      const header = detectTaHeader(
        displayValues,
        studentRowIndex,
        columns.nak,
        columns.kanji
      );
      const subject = buildAcademicSubject(header || 'TA', displayRow, columns);
      const hasData = academicSubjectHasData(subject);
      const score = (header ? 100 : 0) + (hasData ? 10 : 0) +
        (parseFlexibleNumber(subject.numberMark) !== null ? 5 : 0);

      if (score > selectedScore) {
        selected = subject;
        selectedScore = score;
      }
    });

    return selected || {
      name: 'TA',
      nak: '-',
      rawExam: '-',
      shiken: '-',
      numberMark: '-',
      kanjiMark: '-'
    };
  }

  function detectTaHeader(displayValues, studentRowIndex, startColumn, endColumn) {
    const firstRow = Math.max(0, studentRowIndex - 24);

    for (let rowIndex = studentRowIndex - 1; rowIndex >= firstRow; rowIndex--) {
      const cells = (displayValues[rowIndex] || [])
        .slice(startColumn - 1, endColumn)
        .map(value => String(value || '').trim())
        .filter(Boolean);

      for (const cell of cells) {
        const normalized = String(cell)
          .normalize('NFKC')
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        if (
          normalized === 'TA' ||
          /\bTUGAS AKHIR\b/.test(normalized) ||
          /\bFINAL PROJECT\b/.test(normalized) ||
          /\bTHESIS\b/.test(normalized)
        ) {
          return cell;
        }
      }
    }

    return '';
  }

  function getDormAcademicSubjects(nensei, dormCode) {
    if (nensei < 3) return [];
    if (dormCode === 'KSI') return ['Warrior Survival Arts', 'Yokaiology'];
    if (dormCode === 'TSY') {
      return [
        nensei >= 5 ? 'Magitech Creation' : 'Celestial Magic: Navigating Destiny',
        'Alchemy Revolution: New Era Insights'
      ];
    }
    if (dormCode === 'YMY') return ['Dark Sorcery Studies', 'Dark Energy Manipulation'];
    return [];
  }

  function detectSubjectNameFromHeaders(displayValues, studentRowIndex, startColumn, endColumn, candidates) {
    const firstRow = Math.max(0, studentRowIndex - 20);
    const normalizedCandidates = (candidates || []).map(candidate => ({
      original: candidate,
      normalized: normalizeComparableText(candidate)
    }));

    for (let rowIndex = studentRowIndex - 1; rowIndex >= firstRow; rowIndex--) {
      const text = (displayValues[rowIndex] || [])
        .slice(startColumn - 1, endColumn)
        .map(value => String(value || '').trim())
        .filter(Boolean)
        .join(' ');
      const normalized = normalizeComparableText(text);
      if (!normalized) continue;
      for (const candidate of normalizedCandidates) {
        if (normalized.includes(candidate.normalized) || candidate.normalized.includes(normalized)) {
          return candidate.original;
        }
      }
    }
    return '';
  }

  function buildAcademicSubject(name, displayRow, columns) {
    return {
      name: name || '-',
      nak: cleanAcademicMark(displayRow[columns.nak - 1]),
      rawExam: cleanAcademicMark(displayRow[columns.rawExam - 1]),
      shiken: cleanAcademicMark(displayRow[columns.shiken - 1]),
      numberMark: cleanAcademicMark(displayRow[columns.number - 1]),
      kanjiMark: cleanAcademicMark(displayRow[columns.kanji - 1])
    };
  }

  function hasAcademicValues(row, startColumn, endColumn) {
    for (let column = startColumn; column <= endColumn; column++) {
      if (String(row[column - 1] || '').trim() !== '') return true;
    }
    return false;
  }

  function academicSubjectHasData(subject) {
    return [subject.nak, subject.rawExam, subject.shiken, subject.numberMark, subject.kanjiMark]
      .some(value => value !== '-');
  }

  function calculateAcademicAverage(subjects) {
    const numbers = (subjects || [])
      .map(subject => parseFlexibleNumber(subject.numberMark))
      .filter(value => value !== null);
    if (!numbers.length) return '-';
    const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
    return formatPlainNumber(Math.round(average * 100) / 100);
  }

  function cleanAcademicMark(value) {
    const text = String(value == null ? '' : value).normalize('NFKC').trim();
    return text || '-';
  }

  function cleanAcademicText(value) {
    const text = String(value == null ? '' : value)
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim();
    return text || '-';
  }

  function buildXProfile(value) {
    const text = String(value || '').trim();
    if (!text) return { username: '', url: '' };

    const urlMatch = text.match(/https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]+)/i);
    if (urlMatch) {
      return {
        username: `@${urlMatch[1]}`,
        url: `https://x.com/${urlMatch[1]}`
      };
    }

    const username = text.replace(/^@/, '').replace(/\s+/g, '');
    if (/^[A-Za-z0-9_]{1,30}$/.test(username)) {
      return { username: `@${username}`, url: `https://x.com/${username}` };
    }
    return { username: text, url: '' };
  }

  /* V189 — photos the students chose themselves. They lie on top of the
     original from the master sheet; without an entry the original is shown,
     and it also takes over when the chosen file cannot be loaded. */
  const ownPhotos=new Map(),ownPhotoNotes=new Map();
  let ownPhotosKnown=false,ownPhotosAt=0,ownPhotosPending=null;
  const OWN_PHOTO_HOLD_MS=180000,OWN_PHOTO_RETRY_MS=300000;
  const trustedPhotoUrl=value=>{
    const text=String(value||'').trim();
    return /^https:\/\/([a-z0-9-]+\.github\.io|raw\.githubusercontent\.com|drive\.google\.com|lh3\.googleusercontent\.com)\/[^\s"'<>]+$/i.test(text)?text:'';
  };
  function ownPhotoEntry(id,name,photo,thumb,files,updatedAt){
    const full=trustedPhotoUrl(photo);
    if(!id||!full)return null;
    let spare={};
    try{spare=JSON.parse(files||'{}')||{}}catch(error){}
    const raw=trustedPhotoUrl(spare.raw),paths=Array.isArray(spare.github)?spare.github:[];
    return{id,name:String(name||''),photo:full,thumb:trustedPhotoUrl(thumb)||full,updatedAt:String(updatedAt||''),
      rawPhoto:raw&&paths[0]?trustedPhotoUrl(raw+paths[0]):'',rawThumb:raw&&paths[1]?trustedPhotoUrl(raw+paths[1]):''};
  }
  function holdOwnPhotos(){
    const now=Date.now();
    ownPhotoNotes.forEach((note,id)=>{
      if(now-note.at>OWN_PHOTO_HOLD_MS)ownPhotoNotes.delete(id);
      else if(note.entry)ownPhotos.set(id,note.entry);
      else ownPhotos.delete(id);
    });
  }
  function loadOwnPhotos(fresh=false){
    if(!fresh&&ownPhotosAt&&Date.now()-ownPhotosAt<(ownPhotosKnown?CONFIG.CACHE_TTL_MS:OWN_PHOTO_RETRY_MS))return Promise.resolve(ownPhotosKnown);
    if(!ownPhotosPending)ownPhotosPending=(async()=>{
      try{
        const table=await fetchTable({spreadsheetId:CONFIG.MASTER_SPREADSHEET_ID,sheet:CONFIG.OWN_PHOTO_SHEET,range:'A1:F',maxAttempts:1,bypassCache:true});
        const rows=table.display||[],head=(rows[0]||[]).map(value=>String(value||'').trim().toUpperCase());
        /* a missing tab makes Google answer with another one, so the heading decides */
        ownPhotosKnown=head[0]==='GAKUSEI ID'&&head[2]==='PHOTO'&&head[3]==='SMALL PHOTO';
        ownPhotos.clear();
        if(ownPhotosKnown)rows.slice(1).forEach(row=>{
          const entry=ownPhotoEntry(normalizeId(row[0]),row[1],row[2],row[3],row[4],row[5]);
          if(entry)ownPhotos.set(entry.id,entry);
        });
      }catch(error){console.warn('[Mahoutokoro own photos]',error)}
      ownPhotosAt=Date.now();
      holdOwnPhotos();
      ownPhotosPending=null;
      return ownPhotosKnown;
    })();
    return ownPhotosPending;
  }
  /* the rest of the page never waits long for this */
  const ownPhotosSoon=()=>Promise.race([loadOwnPhotos(),new Promise(resolve=>setTimeout(resolve,4000))]);
  const ownPhoto=id=>ownPhotos.get(normalizeId(id))||null;
  function ownPhotoUrls(entry,size){
    const small=Number(String(size||'').replace(/\D/g,''))<=480,main=small?entry.thumb:entry.photo,raw=small?entry.rawThumb:entry.rawPhoto;
    if(!raw)return buildMediaInfo(main,size).previewUrls;
    /* GitHub Pages needs a minute for a new file; until then the raw address is quicker */
    return Date.now()-(Date.parse(entry.updatedAt)||0)<OWN_PHOTO_HOLD_MS?[raw,main]:[main,raw];
  }
  /* the photo of the school system, also when another one lies on top of it */
  const originalValues=new Map();
  function originalPhoto(studentId){
    const value=originalValues.get(normalizeId(studentId));
    return value?buildMediaInfo(value,'w1600').previewUrls||[]:[];
  }
  function buildPhotoInfo(studentId,value,size){
    if(value)originalValues.set(normalizeId(studentId),value);
    const original=buildMediaInfo(value,size),entry=ownPhoto(studentId);
    if(!entry)return original;
    const urls=ownPhotoUrls(entry,size);
    return{raw:entry.photo,fileId:'',url:entry.photo,previewUrl:urls[0]||'',previewUrls:urls.concat(original.previewUrls)};
  }
  /* what this browser has just changed counts at once, before the sheet answers with it */
  function noteOwnPhoto(studentId,result){
    const id=normalizeId(studentId),entry=result?ownPhotoEntry(id,'',result.photo,result.thumb,result.files,result.updatedAt||new Date().toISOString()):null;
    if(!id)return;
    ownPhotoNotes.set(id,{at:Date.now(),entry});
    holdOwnPhotos();
  }
  const ownPhotoList=()=>Array.from(ownPhotos.values()).map(entry=>({...entry,urls:[entry.thumb,entry.rawThumb,entry.photo,entry.rawPhoto].filter(Boolean).concat(entry.rawThumb?[]:buildMediaInfo(entry.thumb,'w240').previewUrls)}))
    .sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));

  /* wording changed by the administrator: {ready, rows:{key:value}}, or null when it could not be read */
  async function getSiteText(fresh=false){
    try{
      const table=await fetchTable({spreadsheetId:CONFIG.MASTER_SPREADSHEET_ID,sheet:CONFIG.SITE_TEXT_SHEET,range:'A1:C',maxAttempts:1,bypassCache:Boolean(fresh)});
      const list=table.display||[],head=(list[0]||[]).map(value=>String(value||'').trim().toUpperCase()),ready=head[0]==='KEY'&&head[1]==='VALUE',rows={};
      if(ready)list.slice(1).forEach(row=>{const key=String(row[0]||'').trim();if(key)rows[key]=String(row[1]==null?'':row[1])});
      return{ready,rows};
    }catch(error){return null}
  }

  function buildMediaInfo(value, size) {
    const raw = String(value || '').trim();
    if (!raw) {
      return {
        raw: '',
        fileId: '',
        url: '',
        previewUrl: '',
        previewUrls: []
      };
    }

    const fileId = extractDriveId(raw);
    if (fileId) {
      const previewUrls = makeDriveImageUrls(fileId, size || 'w1200');
      return {
        raw,
        fileId,
        url: makeDriveViewUrl(fileId),
        previewUrl: previewUrls[0] || '',
        previewUrls
      };
    }

    if (/^https?:\/\//i.test(raw)) {
      return {
        raw,
        fileId: '',
        url: raw,
        previewUrl: raw,
        previewUrls: [raw]
      };
    }

    return {
      raw,
      fileId: '',
      url: '',
      previewUrl: '',
      previewUrls: []
    };
  }

  /*
   * Endpoint pertama sengaja memakai drive.google.com/thumbnail.
   * Ini sama dengan endpoint yang dipakai proyek Apps Script asli dan
   * lebih stabil untuk file gambar Drive publik daripada URL lh3 langsung.
   * URL lain disediakan sebagai fallback bila Google mengubah respons CDN.
   */
  function makeDriveImageUrls(fileId, size) {
    if (!fileId) return [];
    const id = encodeURIComponent(fileId);
    const width = String(size || 'w1200').replace(/[^0-9]/g, '') || '1200';

    return [
      `https://drive.google.com/thumbnail?id=${id}&sz=w${width}`,
      `https://lh3.googleusercontent.com/d/${id}=w${width}`,
      `https://drive.google.com/uc?export=view&id=${id}`
    ];
  }

  function makeDriveImageUrl(fileId, size) {
    return makeDriveImageUrls(fileId, size)[0] || '';
  }

  function makeDriveViewUrl(fileId) {
    return fileId
      ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`
      : '';
  }

  function extractDriveId(value) {
    const text = String(value || '').trim();
    let match = text.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
    if (match) return match[1];
    match = text.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
    if (match) return match[1];
    match = text.match(/^([a-zA-Z0-9_-]{20,})$/);
    return match ? match[1] : '';
  }

  async function fetchTable({
    spreadsheetId,
    sheet,
    range = '',
    tq = '',
    bypassCache = false,
    maxAttempts = 3
  }) {
    const cacheKey = [spreadsheetId, sheet, range, tq].join('|');
    const cached = tableCache.get(cacheKey);
    if (
      !bypassCache &&
      cached &&
      Date.now() - cached.savedAt < CONFIG.CACHE_TTL_MS
    ) {
      return cached.value;
    }

    const params = new URLSearchParams();
    params.set('tqx', 'out:json');
    params.set('headers', '0');
    params.set('sheet', sheet);
    if (range) params.set('range', range);
    if (tq) params.set('tq', tq);
    params.set('_', String(Math.floor(Date.now() / CONFIG.CACHE_TTL_MS)));

    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?${params.toString()}`;
    let lastError = null;

    for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt++) {
      try {
        const response = await fetch(url, { cache: 'no-store', mode: 'cors' });
        if (!response.ok) {
          throw new Error(`gviz HTTP ${response.status} untuk sheet "${sheet}".`);
        }

        const text = await response.text();
        const payload = parseGvizResponse(text);
        if (!payload || payload.status === 'error') {
          const detail = payload && payload.errors && payload.errors[0]
            ? (payload.errors[0].detailed_message || payload.errors[0].message)
            : 'Respons gviz tidak valid.';
          throw new Error(`${detail} [${sheet}]`);
        }

        const value = tableToMatrices(payload.table || { cols: [], rows: [] });
        value.gvizSig = String(payload.sig || '');

        if (!bypassCache) {
          tableCache.set(cacheKey, { savedAt: Date.now(), value });
        }

        return value;
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts) {
          await delayService(180 * attempt);
        }
      }
    }

    throw lastError || new Error(`Data sheet "${sheet}" tidak dapat dimuat.`);
  }

  function delayService(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
  }

  function parseGvizResponse(text) {
    const start = text.indexOf('(');
    const end = text.lastIndexOf(')');
    if (start < 0 || end <= start) throw new Error('Format respons gviz tidak dikenali.');
    const body = text.slice(start + 1, end)
      .replace(/:\s*(?:new\s+)?Date\(([^)]*)\)/g, (_match, args) =>
        `:"__GVIZ_DATE__:${args}"`
      );
    return JSON.parse(body);
  }

  function tableToMatrices(table) {
    const width = Math.max((table.cols || []).length, 1);
    const display = [];
    const raw = [];

    (table.rows || []).forEach(row => {
      const displayRow = new Array(width).fill('');
      const rawRow = new Array(width).fill('');
      const cells = row && Array.isArray(row.c) ? row.c : [];
      for (let index = 0; index < width; index++) {
        const cell = cells[index];
        if (!cell) continue;
        const rawValue = decodeGvizValue(cell.v);
        rawRow[index] = rawValue;
        displayRow[index] = cell.f != null
          ? String(cell.f)
          : displayValue(rawValue);
      }
      display.push(displayRow);
      raw.push(rawRow);
    });

    return { display, raw, cols: table.cols || [] };
  }

  function decodeGvizValue(value) {
    if (typeof value === 'string' && value.startsWith('__GVIZ_DATE__:')) {
      const parts = value.slice('__GVIZ_DATE__:'.length)
        .split(',')
        .map(part => Number(part.trim()));
      const date = new Date(
        parts[0] || 0,
        parts[1] || 0,
        parts[2] || 1,
        parts[3] || 0,
        parts[4] || 0,
        parts[5] || 0,
        parts[6] || 0
      );
      return isNaN(date.getTime()) ? value : date;
    }
    return value == null ? '' : value;
  }

  function displayValue(value) {
    if (value instanceof Date) return formatDateTime(value);
    if (value === true) return 'TRUE';
    if (value === false) return 'FALSE';
    return value == null ? '' : String(value);
  }

  function chooseCellValue(display, raw) {
    const displayText = String(display == null ? '' : display).trim();
    if (/^https?:\/\//i.test(displayText) || extractDriveId(displayText)) return displayText;
    const rawText = String(raw == null ? '' : raw).trim();
    return rawText || displayText;
  }

  function normalizeId(value) {
    return String(value == null ? '' : value)
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .trim();
  }

  function idsMatch(left, right) {
    const a = normalizeId(left);
    const b = normalizeId(right);
    return Boolean(a && b && a === b);
  }

  function isLikelyStudentId(value) {
    const id = normalizeId(value);
    return id.length >= 7 && /\d/.test(id) && /[A-Z]/.test(id);
  }

  function normalizeComparableText(value) {
    return String(value || '')
      .normalize('NFKC')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractSemesterNumber(name) {
    const text = String(name || '')
      .normalize('NFKC')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/[．。]/g, '.')
      .replace(/[–—−]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();

    const arabic = text.match(/\b(\d{1,3})\b/);
    if (arabic) return Number(arabic[1]);
    const romanTokens = text.match(/\b[IVXLCDM]{1,8}\b/g) || [];
    for (const token of romanTokens) {
      const value = romanToNumber(token);
      if (value > 0) return value;
    }
    return -1;
  }

  function romanToNumber(roman) {
    const values = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    const text = String(roman || '').toUpperCase();
    let total = 0;
    let previous = 0;
    for (let index = text.length - 1; index >= 0; index--) {
      const current = values[text[index]] || 0;
      total += current < previous ? -current : current;
      previous = current;
    }
    return total;
  }

  function numberToRoman(number) {
    const values = [
      [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
      [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']
    ];
    let value = Number(number) || 0;
    let output = '';
    values.forEach(([amount, symbol]) => {
      while (value >= amount) {
        output += symbol;
        value -= amount;
      }
    });
    return output;
  }

  function deriveGenerationLabel(studentId) {
    const match = normalizeId(studentId).match(/^(\d{2})/);
    if (!match) return 'GEN. -';
    const generation = 2000 + Number(match[1]) - CONFIG.GENERATION_BASE_YEAR + 1;
    return generation >= 1 && generation <= 99
      ? `GEN. ${String(generation).padStart(2, '0')}`
      : 'GEN. -';
  }

  function parseFlexibleNumber(value) {
    let text = String(value == null ? '' : value)
      .normalize('NFKC')
      .replace(/\s+/g, '')
      .replace(/[^0-9,+\-.]/g, '');
    if (!text) return null;

    const comma = text.lastIndexOf(',');
    const dot = text.lastIndexOf('.');
    if (comma >= 0 && dot >= 0) {
      if (comma > dot) text = text.replace(/\./g, '').replace(',', '.');
      else text = text.replace(/,/g, '');
    } else if (comma >= 0) {
      const decimals = text.length - comma - 1;
      text = decimals > 0 && decimals <= 2
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
    }

    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function formatPlainNumber(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
    return Number.isInteger(value)
      ? String(value)
      : String(Math.round(value * 100) / 100);
  }

  function coerceDate(value) {
    if (value instanceof Date && !isNaN(value.getTime())) return value;
    if (typeof value === 'number' && value > 0) {
      const date = new Date(new Date(1899, 11, 30).getTime() + value * 86400000);
      return isNaN(date.getTime()) ? null : date;
    }

    const text = String(value || '').trim();
    if (!text) return null;
    const localMatch = text.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (localMatch) {
      const date = new Date(
        Number(localMatch[3]),
        Number(localMatch[2]) - 1,
        Number(localMatch[1]),
        Number(localMatch[4] || 0),
        Number(localMatch[5] || 0),
        Number(localMatch[6] || 0)
      );
      return isNaN(date.getTime()) ? null : date;
    }

    const parsed = new Date(text);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  function formatDateTime(value) {
    const date = coerceDate(value);
    if (!date) return '';
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: CONFIG.TIME_ZONE,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date).replace(' at ', ', ');
  }

  function formatDateLong(value) {
    const date = coerceDate(value);
    if (!date) return '';
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: CONFIG.TIME_ZONE,
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    }).format(date);
  }

  function extractDateRangeFromText(text) {
    const monthMap = {
      JANUARI: 0, FEBRUARI: 1, MARET: 2, APRIL: 3, MEI: 4, JUNI: 5,
      JULI: 6, AGUSTUS: 7, SEPTEMBER: 8, OKTOBER: 9, NOVEMBER: 10, DESEMBER: 11,
      JANUARY: 0, FEBRUARY: 1, MARCH: 2, MAY: 4, JUNE: 5, JULY: 6,
      AUGUST: 7, OCTOBER: 9, DECEMBER: 11
    };
    const source = String(text || '').normalize('NFKC').toUpperCase();
    const regex = /(\d{1,2})\s+(JANUARI|FEBRUARI|MARET|APRIL|MEI|JUNI|JULI|AGUSTUS|SEPTEMBER|OKTOBER|NOVEMBER|DESEMBER|JANUARY|FEBRUARY|MARCH|MAY|JUNE|JULY|AUGUST|OCTOBER|DECEMBER)\s+(\d{4})/g;
    const dates = [];
    let match;
    while ((match = regex.exec(source)) !== null) {
      dates.push(new Date(Number(match[3]), monthMap[match[2]], Number(match[1])));
    }
    if (dates.length < 2) return null;
    const start = dates[0];
    const end = dates[1];
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  function padRow(row, length) {
    const output = Array.isArray(row) ? row.slice() : [];
    while (output.length < length) output.push('');
    return output;
  }

  function sanitizeFileName(value) {
    return String(value || 'REPORT.pdf')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_');
  }

  async function mapLimit(items, limit, worker) {
    const output = new Array(items.length);
    let nextIndex = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= items.length) return;
        output[index] = await worker(items[index], index);
      }
    });
    await Promise.all(runners);
    return output;
  }

  async function safeResult(factory, fallback) {
    try {
      return await factory();
    } catch (error) {
      console.warn(error);
      return fallback;
    }
  }

  async function getDetectedAcademicSheets(forceRefresh = false) {
    const sheets = await discoverAcademicSheets(Boolean(forceRefresh));
    return sheets
      .map(sheetName => ({
        sheetName: String(sheetName || '').trim(),
        semesterNumber: extractSemesterNumber(sheetName)
      }))
      .filter(item => item.sheetName && item.semesterNumber >= 0)
      .sort((a, b) => a.semesterNumber - b.semesterNumber);
  }

  return {
    getStudentData,
    getAcademicData,
    getAcademicPdfPayload,
    getCurrentNenseiRecap,
    getCurrentGpRanking,
    getGraduatedGakusei,
    getPromotionRecap,
    getLatestPromotionRecap,
    getDetectedAcademicSheets,
    loadOwnPhotos,
    ownPhotosReady: () => ownPhotosKnown,
    ownPhoto,
    ownPhotoList,
    noteOwnPhoto,
    getSiteText,
    originalPhoto,
    driveImageUrls: makeDriveImageUrls,
    schoolStamps: () => ({headmasterStampUrls: makeDriveImageUrls(CONFIG.HEADMASTER_STAMP_ID, 'w1000'), studentAffairsStampUrls: makeDriveImageUrls(CONFIG.STUDENT_AFFAIRS_STAMP_ID, 'w1000')})
  };
})();


/* =========================================================
   ACADEMIC RECORD PUBLICATION CONTROL — V105
   ---------------------------------------------------------
   Student-facing rule:
   - Existing/older A.R. semesters are visible by default.
   - The newest detected A.R. semester is HIDDEN by default
     until Admin explicitly publishes it.
   - Explicit Admin choices always override the default.
   - DEVOTED STUDENT is not an A.R. tab and stays visible.

   GLOBAL MODE:
   Paste the deployed Apps Script Web App /exec URL below.
   When blank, the Admin UI works in LOCAL TEST MODE only.
   ========================================================= */
const ACADEMIC_PUBLICATION_CONFIG=Object.freeze({
  /*
   * V133 — Academic Publication now uses the SAME deployed global Portal
   * backend as Gakusei login / SOA. No second deployment or second URL.
   */
  API_URL:'https://script.google.com/macros/s/AKfycbzgr2KVBm9Iibql6pTqo-d5lrgddNYXOnpN4GC1cENGjSFnHBEBbmZHEDU7Cea2LvHy/exec',
  LOCAL_SETTINGS_KEY:'mahoutokoro-academic-publication-v1',
  GLOBAL_CACHE_KEY:'mahoutokoro-academic-publication-global-cache-v1',
  ADMIN_PASSWORD_SHA256:'6d00671b21139644b658cb6f0184e5f4e7893dd3e299045d8d93049df01e319c',
  REQUEST_TIMEOUT_MS:12000
});

const AcademicPublicationControl=(()=>{
  let settings={version:1,configured:false,semesters:{},updatedAt:'',updatedBy:'',source:'default'};
  let readyPromise=null;
  let catalog=[];
  let adminAuthenticated=false;
  let adminPasswordMemory='';
  /* 'admin' or 'developer'; a developer has a session of the server instead of a password */
  let adminRole='';
  let developerState={connected:false,adminChanged:'',firstPin:false};
  let storageMode='LOCAL TEST MODE';
  let remoteError='';
  /*
   * One-time bridge for installations that already have Admin decisions in
   * the old browser-local storage. It is never allowed to write globally
   * until the real Admin password has been authenticated.
   */
  let migrationCandidate=null;

  function apiUrl(){
    const runtime=typeof window!=='undefined'&&window.MAHOUTOKORO_ADMIN_API_URL
      ? String(window.MAHOUTOKORO_ADMIN_API_URL).trim()
      : '';
    return runtime||String(ACADEMIC_PUBLICATION_CONFIG.API_URL||'').trim();
  }

  function normalizeSemesterMap(value){
    const output={};
    if(!value||typeof value!=='object')return output;
    Object.keys(value).forEach(key=>{
      const number=Number(key);
      if(!Number.isInteger(number)||number<0)return;
      if(typeof value[key]==='boolean')output[String(number)]=value[key];
    });
    return output;
  }

  function normalizeSettings(value,source){
    const input=value&&typeof value==='object'?value:{};
    return{
      version:1,
      configured:Boolean(input.configured),
      semesters:normalizeSemesterMap(input.semesters),
      updatedAt:String(input.updatedAt||''),
      updatedBy:String(input.updatedBy||''),
      source:source||String(input.source||'default')
    };
  }

  function loadLocalSettings(){
    try{
      const parsed=JSON.parse(localStorage.getItem(ACADEMIC_PUBLICATION_CONFIG.LOCAL_SETTINGS_KEY)||'null');
      return normalizeSettings(parsed,'local');
    }catch(error){
      return normalizeSettings(null,'default');
    }
  }

  function saveLocalSettings(next){
    try{localStorage.setItem(ACADEMIC_PUBLICATION_CONFIG.LOCAL_SETTINGS_KEY,JSON.stringify(next))}catch(error){}
  }

  function loadGlobalCacheSettings(){
    try{
      const parsed=JSON.parse(localStorage.getItem(ACADEMIC_PUBLICATION_CONFIG.GLOBAL_CACHE_KEY)||'null');
      return normalizeSettings(parsed,'global-cache');
    }catch(error){
      return normalizeSettings(null,'default');
    }
  }

  function saveGlobalCacheSettings(next){
    try{localStorage.setItem(ACADEMIC_PUBLICATION_CONFIG.GLOBAL_CACHE_KEY,JSON.stringify(next))}catch(error){}
  }

  async function fetchJsonWithTimeout(url,options={}){
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),ACADEMIC_PUBLICATION_CONFIG.REQUEST_TIMEOUT_MS):null;
    try{
      const response=await fetch(url,{...options,signal:controller?controller.signal:undefined,cache:'no-store',redirect:'follow'});
      if(!response.ok)throw new Error('HTTP '+response.status);
      return await response.json();
    }finally{
      if(timer)clearTimeout(timer);
    }
  }

  function jsonpRequest(baseUrl,params={}){
    return new Promise((resolve,reject)=>{
      const callback='__mahoutokoroPublicationJsonp_'+Date.now()+'_'+Math.random().toString(36).slice(2);
      const script=document.createElement('script');
      const url=new URL(baseUrl,location.href);
      Object.keys(params).forEach(key=>url.searchParams.set(key,String(params[key])));
      url.searchParams.set('callback',callback);
      url.searchParams.set('_',String(Date.now()));
      let settled=false;
      const cleanup=()=>{
        if(script.parentNode)script.parentNode.removeChild(script);
        try{delete window[callback]}catch(error){window[callback]=undefined}
      };
      const timer=setTimeout(()=>{
        if(settled)return;
        settled=true;cleanup();reject(new Error('Publication settings request timed out.'));
      },ACADEMIC_PUBLICATION_CONFIG.REQUEST_TIMEOUT_MS);
      window[callback]=payload=>{
        if(settled)return;
        settled=true;clearTimeout(timer);cleanup();resolve(payload);
      };
      script.onerror=()=>{
        if(settled)return;
        settled=true;clearTimeout(timer);cleanup();reject(new Error('Publication settings endpoint could not be reached.'));
      };
      script.src=url.toString();
      script.async=true;
      document.head.appendChild(script);
    });
  }

  async function readRemoteSettings(url){
    const separator=url.includes('?')?'&':'?';
    try{
      return await fetchJsonWithTimeout(url+separator+'action=getPublicationSettings&_='+Date.now());
    }catch(fetchError){
      return await jsonpRequest(url,{action:'getPublicationSettings'});
    }
  }

  function postRemoteSettingsViaHiddenForm(url,password,next){
    return new Promise((resolve,reject)=>{
      try{
        const frameName='mahoutokoroAdminPost_'+Date.now()+'_'+Math.random().toString(36).slice(2);
        const iframe=document.createElement('iframe');
        iframe.name=frameName;
        iframe.setAttribute('aria-hidden','true');
        iframe.tabIndex=-1;
        iframe.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;border:0';
        const form=document.createElement('form');
        form.method='POST';
        form.action=url;
        form.target=frameName;
        form.style.display='none';
        const fields={
          action:'savePublicationSettings',
          password:String(password||''),
          settings:JSON.stringify(next)
        };
        Object.keys(fields).forEach(name=>{
          const input=document.createElement('input');
          input.type='hidden';input.name=name;input.value=fields[name];form.appendChild(input);
        });
        document.body.appendChild(iframe);
        document.body.appendChild(form);
        form.submit();
        setTimeout(()=>{
          try{form.remove();iframe.remove()}catch(error){}
          resolve(true);
        },1100);
      }catch(error){reject(error)}
    });
  }

  async function writeRemoteSettings(url,password,next){
    const body=new URLSearchParams();
    body.set('action','savePublicationSettings');
    body.set('password',String(password||''));
    body.set('settings',JSON.stringify(next));

    /*
     * The Portal backend already accepts cross-origin POST for SOA.
     * Use the same proven route first. Keep the previous hidden-form path as
     * a compatibility fallback for browsers that block the redirected fetch.
     */
    try{
      return await fetchJsonWithTimeout(url,{
        method:'POST',
        body,
        redirect:'follow',
        credentials:'omit'
      });
    }catch(fetchError){
      await postRemoteSettingsViaHiddenForm(url,password,next);
      return await readRemoteSettings(url);
    }
  }

  async function loadSettings(force=false){
    if(readyPromise&&!force)return readyPromise;
    readyPromise=(async()=>{
      const url=apiUrl();
      const legacyLocal=loadLocalSettings();
      remoteError='';

      if(!url){
        settings=legacyLocal;
        storageMode='LOCAL TEST MODE';
        return settings;
      }

      try{
        const payload=await readRemoteSettings(url);
        if(!payload||payload.success===false){
          throw new Error(payload&&payload.message?payload.message:'Invalid settings response.');
        }

        const remoteSettings=normalizeSettings(payload.settings||payload,'remote');

        /*
         * Preserve old browser-local Admin decisions only as a migration
         * candidate. Students never use this candidate as the global source.
         * It can be uploaded only after the Admin password is authenticated.
         */
        migrationCandidate=(
          !remoteSettings.configured &&
          legacyLocal.configured
        ) ? legacyLocal : null;

        settings=remoteSettings;
        storageMode='GLOBAL REMOTE MODE';
        saveGlobalCacheSettings(settings);

        /*
         * Do not overwrite the legacy local copy while a migration is pending.
         * After a successful global save it is mirrored again as a backup.
         */
        if(!migrationCandidate)saveLocalSettings(settings);
      }catch(error){
        remoteError=error&&error.message?error.message:String(error);

        /*
         * In global mode, never treat arbitrary old per-browser publication
         * decisions as authoritative. Use only the last successfully fetched
         * GLOBAL snapshot as the offline fallback.
         */
        settings=loadGlobalCacheSettings();
        migrationCandidate=null;
        storageMode='OFFLINE FALLBACK';
      }
      return settings;
    })();
    return readyPromise;
  }

  function semesterNumberFrom(value){
    const text=String(value||'').normalize('NFKC').toUpperCase();
    let match=text.match(/(?:^|[^0-9])(\d{1,3})\s*A\s*\.?\s*R\s*\.?/i);
    if(!match)match=text.match(/A\s*\.?\s*R\s*\.?\s*(\d{1,3})/i);
    if(!match)match=text.match(/(?:^|[^0-9])(\d{1,3})(?:$|[^0-9])/);
    return match?Number(match[1]):-1;
  }

  function numberForRecord(record){
    const direct=Number(record&&record.semesterNumber);
    if(Number.isInteger(direct)&&direct>=0)return direct;
    return semesterNumberFrom(record&&record.sheetName||record&&record.semesterTitle||'');
  }

  function latestNumberFromData(data,records){
    const explicit=semesterNumberFrom(data&&data.latestSemesterTitle||'');
    const numbers=(records||[])
      .filter(record=>record&&record.recordType!=='GRADUATED_DEVOTED')
      .map(numberForRecord)
      .filter(number=>Number.isInteger(number)&&number>=0);
    if(explicit>=0)numbers.push(explicit);
    return numbers.length?Math.max(...numbers):-1;
  }

  function hasExplicitDecision(number){
    return Object.prototype.hasOwnProperty.call(settings.semesters,String(number));
  }

  function isPublished(number,latestNumber){
    if(number<0)return true;
    const key=String(number);
    if(Object.prototype.hasOwnProperty.call(settings.semesters,key))return Boolean(settings.semesters[key]);
    return number===latestNumber?false:true;
  }

  function publicationReason(number,latestNumber){
    if(hasExplicitDecision(number))return isPublished(number,latestNumber)?'PUBLISHED BY ADMIN':'UNPUBLISHED BY ADMIN';
    if(number===latestNumber)return 'AWAITING ADMIN DECISION';
    return 'DEFAULT PUBLISHED';
  }

  function filterAcademicData(data){
    const source=data&&typeof data==='object'?data:{};
    const all=Array.isArray(source.records)?source.records:[];
    const latestNumber=latestNumberFromData(source,all);
    const visible=[];
    const hidden=[];
    all.forEach(record=>{
      if(!record)return;
      if(record.recordType==='GRADUATED_DEVOTED'){
        visible.push(record);
        return;
      }
      const number=numberForRecord(record);
      if(isPublished(number,latestNumber))visible.push(record);
      else hidden.push(record);
    });
    return{
      ...source,
      records:visible,
      publicationHiddenCount:hidden.length,
      publicationHiddenSemesters:hidden.map(record=>record.sheetName||record.semesterTitle||''),
      publicationLatestNumber:latestNumber,
      publicationLatestExplicit:latestNumber>=0?hasExplicitDecision(latestNumber):false,
      publicationMode:storageMode,
      message:visible.length
        ? source.message||''
        : source.message||'No Academic Records are currently available.'
    };
  }

  function filterPdfPayload(payload){
    const source=payload&&typeof payload==='object'?payload:{};
    const records=Array.isArray(source.records)?source.records:[];
    const latestNumber=latestNumberFromData(source,records);
    const visible=records.filter(record=>{
      if(!record)return false;
      if(record.recordType==='GRADUATED_DEVOTED')return true;
      return isPublished(numberForRecord(record),latestNumber);
    });
    return{
      ...source,
      records:visible,
      unrecordedAchievements:(Array.isArray(source.unrecordedAchievements)?source.unrecordedAchievements:[])
        .filter(item=>isPublished(Number(item.semesterNumber),latestNumber)),
      matchedRecordCount:visible.length,
      totalTimelineCount:visible.length
    };
  }

  async function sha256(text){
    if(!window.crypto||!window.crypto.subtle)throw new Error('Secure browser crypto is unavailable.');
    const bytes=new TextEncoder().encode(String(text||''));
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(hash)).map(byte=>byte.toString(16).padStart(2,'0')).join('');
  }

  /* the server decides; null when its Foto_dan_Teks.gs does not know these logins yet */
  async function askRole(action,params){
    if(!apiUrl())return null;
    try{const answer=await SiteBackend.guest(action,params,40000);return answer.role?answer:null}
    catch(error){if(/unknown/i.test(error.message))return null;throw error}
  }

  async function developerLogin(pin){
    const answer=await askRole('developerLogin',{pin});
    if(!answer)throw new Error('The developer area is not connected yet. Update Foto_dan_Teks.gs in Apps Script and deploy a new version.');
    renewDeveloper(answer);
    return true;
  }
  function renewDeveloper(answer){
    adminAuthenticated=true;
    adminRole='developer';
    adminPasswordMemory=String(answer.token||'');
    developerState={connected:Boolean(answer.connected),adminChanged:String(answer.adminChanged||''),firstPin:Boolean(answer.firstPin)};
  }

  async function login(password){
    if(!await askRole('adminLogin',{password})){
      const hash=await sha256(password);
      if(hash!==ACADEMIC_PUBLICATION_CONFIG.ADMIN_PASSWORD_SHA256){
        adminAuthenticated=false;
        adminPasswordMemory='';
        throw new Error('Incorrect administrator password.');
      }
    }

    adminAuthenticated=true;
    adminRole='admin';
    adminPasswordMemory=String(password||'');

    /*
     * V133 one-time migration:
     * If the new global backend has never been configured, carry forward the
     * existing Admin browser's old Publish/Unpublish matrix after successful
     * Admin authentication. A student browser can never trigger this write.
     */
    if(migrationCandidate&&apiUrl()&&!settings.configured){
      const candidate=migrationCandidate;
      try{
        await save(candidate.semesters);
        migrationCandidate=null;
      }catch(error){
        migrationCandidate=candidate;
        remoteError='Legacy publication migration is pending: '+(error&&error.message?error.message:String(error));
      }
    }

    return true;
  }

  function logout(){
    if(adminRole==='developer')SiteBackend.admin('developerLogout',{}).catch(()=>{});
    adminAuthenticated=false;
    adminRole='';
    adminPasswordMemory='';
    developerState={connected:false,adminChanged:'',firstPin:false};
  }

  async function getCatalog(force=false){
    try{
      const result=await GakuseiDataService.getDetectedAcademicSheets(Boolean(force));
      catalog=Array.isArray(result)?result.filter(item=>item&&Number.isInteger(Number(item.semesterNumber))):[];
    }catch(error){
      if(!catalog.length){
        catalog=Array.from({length:20},(_,index)=>({sheetName:(index+1)+' A.R.',semesterNumber:index+1}));
      }
      remoteError=remoteError||(error&&error.message?error.message:String(error));
    }
    return catalog.slice();
  }

  function getCatalogSnapshot(){return catalog.slice()}
  function getSettings(){return normalizeSettings(settings,settings.source)}
  function getLatestCatalogItem(){return catalog.length?catalog[catalog.length-1]:null}

  async function save(nextSemesterMap){
    if(!adminAuthenticated)throw new Error('Admin authentication is required.');

    const next=normalizeSettings({
      configured:true,
      semesters:nextSemesterMap,
      updatedAt:new Date().toISOString(),
      updatedBy:'ADMIN'
    },'local');

    const url=apiUrl();
    if(!url){
      settings=next;
      saveLocalSettings(next);
      storageMode='LOCAL TEST MODE';
      return{success:true,localOnly:true,settings};
    }

    try{
      const verification=await writeRemoteSettings(url,adminPasswordMemory,next);
      if(!verification||verification.success===false){
        throw new Error(verification&&verification.message?verification.message:'Remote save verification failed.');
      }

      const verified=normalizeSettings(verification.settings||verification,'remote');
      const expected=JSON.stringify(normalizeSemesterMap(next.semesters));
      const actual=JSON.stringify(normalizeSemesterMap(verified.semesters));
      if(expected!==actual){
        throw new Error('Remote settings did not match the requested publication state. Check the Admin password and Web App deployment permissions.');
      }

      settings=verified;
      migrationCandidate=null;
      storageMode='GLOBAL REMOTE MODE';
      remoteError='';

      /* Local storage is only a cache/backup after GLOBAL verification. */
      saveGlobalCacheSettings(settings);
      saveLocalSettings(settings);

      return{success:true,localOnly:false,settings};
    }catch(error){
      /*
       * Never pretend an unsaved per-browser change is global. Keep the last
       * verified global state active and report the backend failure.
       */
      storageMode='OFFLINE FALLBACK';
      remoteError=error&&error.message?error.message:String(error);
      throw new Error('Global settings could not be saved: '+remoteError);
    }
  }

  function setLocalSettingsForPreview(next){
    settings=normalizeSettings(next,'preview');
    storageMode='PREVIEW';
  }

  return{
    ready:loadSettings,
    reload:()=>loadSettings(true),
    getCatalog,
    getCatalogSnapshot,
    getLatestCatalogItem,
    getSettings,
    isPublished,
    hasExplicitDecision,
    publicationReason,
    filterAcademicData,
    filterPdfPayload,
    login,
    logout,
    developerLogin,
    renewDeveloper,
    noteDeveloper:patch=>{Object.assign(developerState,patch)},
    developer:()=>Object.assign({},developerState),
    isAdmin:()=>adminAuthenticated,
    isDeveloper:()=>adminAuthenticated&&adminRole==='developer',
    getAdminPasswordForBackend:()=>adminAuthenticated?adminPasswordMemory:'',
    save,
    getStorageMode:()=>storageMode,
    getRemoteError:()=>remoteError,
    getApiUrl:apiUrl,
    setLocalSettingsForPreview
  };
})();


const AUTO_REFRESH_MS=60000;let currentStudentId='',currentStudentName='',refreshTimer=null,gpRankingTimer=null,gpRankingLoadToken=0,pdfBusy=false,promotionData=null,promotionPublishedCatalog=[],promotionCatalogLatestNumber=-1,promotionLoadToken=0,currentTheme='front',currentDocumentReview=null,academicLoadToken=0,currentAcademicReady=false,academicLoadPromise=null;

/* =========================================================
   V111 — GAKUSEI LOGIN + SOA FRONTEND BRIDGE
   ---------------------------------------------------------
   - Uses the deployed MAHOUTOKORO PORTAL API.
   - Session token is stored only in sessionStorage.
   - SOA UI is rendered only when the authenticated ID equals
     the student record currently open in the portal.
   - The browser never supplies a student ID to submitSOA;
     backend identity comes from the authenticated session.
   ========================================================= */
const SOA_PORTAL_CONFIG=Object.freeze({
  API_URL:'https://script.google.com/macros/s/AKfycbzgr2KVBm9Iibql6pTqo-d5lrgddNYXOnpN4GC1cENGjSFnHBEBbmZHEDU7Cea2LvHy/exec',
  TOKEN_KEY:'mahoutokoro-gakusei-auth-token-v1',
  SUBMITTED_KEY:'mahoutokoro-soa-submitted-v1',
  REQUEST_TIMEOUT_MS:18000
});

const SOAAccessControl=(()=>{
  let enabled=false;
  let loaded=false;
  let updatedAt='';
  let lastLoadedAt=0;
  let loadPromise=null;

  async function request(params){
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),SOA_PORTAL_CONFIG.REQUEST_TIMEOUT_MS):null;
    try{
      const body=new URLSearchParams();
      Object.keys(params||{}).forEach(key=>body.set(key,String(params[key]==null?'':params[key])));
      const response=await fetch(SOA_PORTAL_CONFIG.API_URL,{
        method:'POST',body,redirect:'follow',cache:'no-store',credentials:'omit',
        signal:controller?controller.signal:undefined
      });
      if(!response.ok)throw new Error('Portal API HTTP '+response.status);
      const text=await response.text();
      try{return JSON.parse(text)}catch(error){throw new Error('Portal API returned an unreadable response.')}
    }catch(error){
      if(error&&error.name==='AbortError')throw new Error('Portal API request timed out.');
      throw error;
    }finally{if(timer)clearTimeout(timer)}
  }

  function applyState(result){
    if(!result||result.success===false)throw new Error(result&&result.message?result.message:'SOA access state could not be loaded.');
    enabled=Boolean(result.enabled);
    updatedAt=String(result.updatedAt||'');
    loaded=true;
    lastLoadedAt=Date.now();
    syncAdminSOAAccessUi();
    return snapshot();
  }

  function snapshot(){return{enabled,loaded,updatedAt}}
  function isOpen(){return Boolean(loaded&&enabled)}
  function isLoaded(){return loaded}

  async function refresh(force=false){
    if(!force&&loaded&&Date.now()-lastLoadedAt<15000)return snapshot();
    if(loadPromise&&!force)return loadPromise;
    loadPromise=request({action:'getSOAAccess'}).then(applyState).finally(()=>{loadPromise=null});
    return loadPromise;
  }

  async function setEnabled(next){
    if(!AcademicPublicationControl.isAdmin())throw new Error('Administrator authentication is required.');
    const password=AcademicPublicationControl.getAdminPasswordForBackend();
    if(!password)throw new Error('Administrator password session is unavailable. Please login as Admin again.');
    const result=await request({action:'setSOAAccess',password,enabled:next?'true':'false'});
    return applyState(result);
  }

  return{refresh,setEnabled,isOpen,isLoaded,getState:snapshot};
})();

const AdminSOAApplications=(()=>{
  async function request(params){
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),SOA_PORTAL_CONFIG.REQUEST_TIMEOUT_MS):null;
    try{
      const body=new URLSearchParams();
      Object.keys(params||{}).forEach(key=>body.set(key,String(params[key]==null?'':params[key])));
      const response=await fetch(SOA_PORTAL_CONFIG.API_URL,{
        method:'POST',body,redirect:'follow',cache:'no-store',credentials:'omit',
        signal:controller?controller.signal:undefined
      });
      if(!response.ok)throw new Error('Portal API HTTP '+response.status);
      const text=await response.text();
      try{return JSON.parse(text)}catch(error){throw new Error('Portal API returned an unreadable response.')}
    }catch(error){
      if(error&&error.name==='AbortError')throw new Error('Portal API request timed out.');
      throw error;
    }finally{if(timer)clearTimeout(timer)}
  }

  async function getRecap(){
    if(!AcademicPublicationControl.isAdmin())throw new Error('Administrator authentication is required.');
    const password=AcademicPublicationControl.getAdminPasswordForBackend();
    if(!password)throw new Error('Administrator password session is unavailable. Please login as Admin again.');
    const result=await request({action:'getSOARecap',password});
    if(!result||result.success===false)throw new Error(result&&result.message?result.message:'SOA recap could not be loaded.');
    return result;
  }

  async function annul(item){
    if(!AcademicPublicationControl.isAdmin())throw new Error('Administrator authentication is required.');
    const password=AcademicPublicationControl.getAdminPasswordForBackend();
    if(!password)throw new Error('Administrator password session is unavailable. Please login as Admin again.');
    const result=await request({
      action:'adminAnnulSOA',password,
      studentId:item&&item.studentId||'',
      submittedSemester:item&&item.submittedSemester||'',
      soaSemester:item&&item.soaSemester||'',
      subject:item&&item.subject||''
    });
    if(!result||result.success===false)throw new Error(result&&result.message?result.message:'SOA application could not be annulled.');
    return result;
  }

  return{getRecap,annul};
})();

const StudentPortalAuth=(()=>{
  let token='';
  let student=null;
  let restorePromise=null;
  let applications=[];
  let applicationsCurrentSemester='';
  let applicationsLoadedAt=0;

  function normalizeId(value){
    return String(value==null?'':value).normalize('NFKC').toUpperCase().replace(/\s+/g,'').trim();
  }
  function normalizeSemester(value){
    const text=String(value==null?'':value).normalize('NFKC').toUpperCase().trim();
    const match=text.match(/(\d{1,3})\s*A\s*\.?\s*R\s*\.?/);
    return match?Number(match[1])+' A.R.':text;
  }
  function normalizeSubject(value){
    return String(value==null?'':value).normalize('NFKC').toUpperCase().replace(/\s+/g,' ').trim();
  }

  function current(){return student?{id:student.id,name:student.name}:null}
  function isAuthenticated(){return Boolean(token&&student&&student.id)}
  function matchesStudent(studentId){return isAuthenticated()&&normalizeId(student&&student.id)===normalizeId(studentId)}

  async function post(params){
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),SOA_PORTAL_CONFIG.REQUEST_TIMEOUT_MS):null;
    try{
      const body=new URLSearchParams();
      Object.keys(params||{}).forEach(key=>body.set(key,String(params[key]==null?'':params[key])));
      const response=await fetch(SOA_PORTAL_CONFIG.API_URL,{
        method:'POST',body,redirect:'follow',cache:'no-store',credentials:'omit',
        signal:controller?controller.signal:undefined
      });
      if(!response.ok)throw new Error('Portal API HTTP '+response.status);
      const text=await response.text();
      try{return JSON.parse(text)}catch(error){throw new Error('Portal API returned an unreadable response.')}
    }catch(error){
      if(error&&error.name==='AbortError')throw new Error('Portal API request timed out.');
      throw error;
    }finally{if(timer)clearTimeout(timer)}
  }

  /* The login stays on this device until Log Out. A session of the server ends
     by itself after some hours; "keep" is a random key that only opens a new
     one (never the password), and stops working when the password changes. */
  const KEEP_KEY='mahoutokoro-gakusei-login-v2';
  let keep='',renewing=null;
  function remember(){
    try{localStorage.setItem(KEEP_KEY,JSON.stringify({token,keep,student}))}catch(error){safeSessionSet(SOA_PORTAL_CONFIG.TOKEN_KEY,token)}
  }
  function recall(){
    try{const kept=JSON.parse(localStorage.getItem(KEEP_KEY)||'null');if(kept&&typeof kept==='object'&&kept.token)return kept}catch(error){}
    const old=String(safeSessionGet(SOA_PORTAL_CONFIG.TOKEN_KEY)||'').trim();
    return old?{token:old}:null;
  }
  const personOf=source=>({id:String(source.id||''),name:String(source.name||'')});
  /* true when a new session was opened */
  function renew(){
    if(!keep)return Promise.resolve(false);
    if(!renewing)renewing=(async()=>{
      try{
        const result=await post({action:'resumeLogin',keep});
        if(result&&result.success&&result.token&&result.student){token=String(result.token);student=personOf(result.student);remember();return true}
        if(result&&result.gone)clearLocal();
      }catch(error){}
      return false;
    })().finally(()=>{renewing=null});
    return renewing;
  }
  const ended=result=>Boolean(result)&&result.success===false&&(result.authenticated===false||/log ?in|session|sesi|expired|unauthori[sz]ed/i.test(String(result.message||'')));
  /* a command of the student; a session that has run out is renewed once */
  async function ask(params){
    const result=await post(Object.assign({},params,{token}));
    return ended(result)&&await renew()?post(Object.assign({},params,{token})):result;
  }

  function clearApplications(){applications=[];applicationsCurrentSemester='';applicationsLoadedAt=0}
  function reconcileSubmittedCacheWithApplications(){
    if(!student||!student.id)return;
    const prefix=normalizeId(student.id)+'|';
    const set=loadSubmitted();
    Array.from(set).forEach(key=>{
      if(String(key||'').startsWith(prefix))set.delete(key);
    });
    applications.forEach(item=>{
      const key=submittedKey(item&&item.soaSemester,item&&item.subject);
      if(key)set.add(key);
    });
    safeSessionSet(SOA_PORTAL_CONFIG.SUBMITTED_KEY,JSON.stringify(Array.from(set)));
  }

  function applyApplications(result){
    applications=result&&Array.isArray(result.rows)?result.rows.slice():[];
    applicationsCurrentSemester=String(result&&result.currentSemester||'');
    applicationsLoadedAt=Date.now();
    reconcileSubmittedCacheWithApplications();
    return applications.slice();
  }

  async function refreshApplications(force=false){
    if(!isAuthenticated()){clearApplications();return[]}
    if(!force&&applicationsLoadedAt&&Date.now()-applicationsLoadedAt<30000)return applications.slice();
    const result=await ask({action:'getMySOAApplications'});
    if(!result||result.success===false){
      if(result&&result.authenticated===false&&!keep)clearLocal();
      throw new Error(result&&result.message?result.message:'SOA application history could not be loaded.');
    }
    return applyApplications(result);
  }

  function findApplication(semester,subject){
    const wantedSemester=normalizeSemester(semester);
    const wantedSubject=normalizeSubject(subject);
    const matches=applications.filter(item=>
      normalizeSemester(item&&item.soaSemester)===wantedSemester&&
      normalizeSubject(item&&item.subject)===wantedSubject
    );
    if(!matches.length)return null;
    matches.sort((a,b)=>(Number(b&&b.rowNumber)||0)-(Number(a&&a.rowNumber)||0));
    return matches[0];
  }

  function clearLocal(){
    token='';student=null;keep='';clearApplications();safeSessionRemove(SOA_PORTAL_CONFIG.TOKEN_KEY);
    try{localStorage.removeItem(KEEP_KEY)}catch(error){}
    syncStudentAuthUi();
  }

  async function restore(){
    if(restorePromise)return restorePromise;
    restorePromise=(async()=>{
      const kept=recall(),saved=kept?String(kept.token||''):'';
      if(!saved){syncStudentAuthUi();return false}
      keep=String(kept.keep||'');
      try{
        const result=await post({action:'checkSession',token:saved});
        if(result&&result.success&&result.authenticated&&result.student){token=saved;student=personOf(result.student);remember();safeSessionRemove(SOA_PORTAL_CONFIG.TOKEN_KEY)}
        else if(!keep){clearLocal();return false}
        else if(!await renew()){
          /* no answer just now: still the same student, the next command tries again */
          if(!keep)return false;
          token=saved;student=kept.student&&kept.student.id?personOf(kept.student):null;
          syncStudentAuthUi();
          return isAuthenticated();
        }
        try{await refreshApplications(true)}catch(error){}
        syncStudentAuthUi();
        return true;
      }catch(error){
        /* offline: the login stays */
        token=saved;
        if(kept.student&&kept.student.id)student=personOf(kept.student);
        syncStudentAuthUi();
        return isAuthenticated();
      }
    })();
    return restorePromise;
  }

  async function login(studentId,password){
    const result=await post({action:'login',studentId,password,keep:'1'});
    if(!result||!result.success||!result.token||!result.student){
      throw new Error(result&&result.message?result.message:'Login failed.');
    }
    token=String(result.token);
    student=personOf(result.student);
    keep=String(result.keep||'');
    remember();
    clearApplications();
    try{await refreshApplications(true)}catch(error){}
    syncStudentAuthUi();
    return result;
  }

  async function logout(){
    const previous=token,key=keep;
    clearLocal();
    if(previous){try{await post({action:'logout',token:previous,keep:key})}catch(error){}}
    return true;
  }

  function rememberSubmittedApplication(payload,result){
    if(!student||!student.id)return null;

    const soaSemester=String(payload&&payload.soaSemester||'').trim();
    const subjectName=String(payload&&payload.subject||'').trim();
    if(!soaSemester||!subjectName)return null;

    const localApplication={
      studentId:String(student.id||''),
      submittedSemester:String(result&&result.submittedSemester||applicationsCurrentSemester||''),
      soaSemester,
      originalMark:String(payload&&payload.originalMark||'').trim(),
      subject:subjectName,
      currentMark:String(result&&result.currentMark||'').trim(),
      status:String(result&&result.status||'ACTIVE').trim()||'ACTIVE',
      rowNumber:Number(result&&result.rowNumber)||0,
      optimistic:true
    };

    const wantedSemester=normalizeSemester(soaSemester);
    const wantedSubject=normalizeSubject(subjectName);
    const existingIndex=applications.findIndex(item=>
      normalizeSemester(item&&item.soaSemester)===wantedSemester&&
      normalizeSubject(item&&item.subject)===wantedSubject
    );

    if(existingIndex>=0){
      applications[existingIndex]={...applications[existingIndex],...localApplication};
    }else{
      applications.push(localApplication);
    }

    /*
     * Make the successful server response visible immediately. This prevents
     * the button from falling back to APPLY SOA while a second history request
     * is still pending or slow.
     */
    applicationsLoadedAt=Date.now();
    markSubmitted(soaSemester,subjectName);
    return localApplication;
  }

  async function submitSOA(payload){
    if(!isAuthenticated())throw new Error('Please login first.');
    if(!matchesStudent(currentStudentId))throw new Error('SOA is only available on the authenticated Gakusei record.');
    const result=await ask({
      action:'submitSOA',
      soaSemester:payload&&payload.soaSemester||'',
      originalMark:payload&&payload.originalMark||'',
      subject:payload&&payload.subject||''
    });

    /*
     * V125: the submit request itself is the authoritative success signal.
     * Do not block the button on a second getMySOAApplications round-trip.
     */
    if(result&&(result.success||result.duplicate)){
      rememberSubmittedApplication(payload,result);
    }
    return result;
  }

  async function cancelSOA(payload){
    if(!isAuthenticated())throw new Error('Please login first.');
    if(!matchesStudent(currentStudentId))throw new Error('SOA cancellation is only available on the authenticated Gakusei record.');
    const result=await ask({
      action:'cancelSOA',
      soaSemester:payload&&payload.soaSemester||'',
      subject:payload&&payload.subject||''
    });
    if(result&&result.success){
      try{await refreshApplications(true)}catch(error){}
    }
    return result;
  }

  function submittedKey(semester,subject){
    if(!student)return'';
    return[normalizeId(student.id),normalizeSemester(semester),normalizeSubject(subject)].join('|');
  }
  function loadSubmitted(){
    try{const parsed=JSON.parse(safeSessionGet(SOA_PORTAL_CONFIG.SUBMITTED_KEY)||'[]');return new Set(Array.isArray(parsed)?parsed:[])}catch(error){return new Set()}
  }
  function isSubmitted(semester,subject){
    if(findApplication(semester,subject))return true;
    /*
     * Once the authenticated application list has been loaded successfully,
     * OUTPUT/backend is authoritative. This prevents an old sessionStorage
     * marker from keeping CANCEL APPLY visible after Admin ANNUL removed the
     * request from OUTPUT.
     */
    if(applicationsLoadedAt)return false;
    const key=submittedKey(semester,subject);return Boolean(key&&loadSubmitted().has(key));
  }
  function markSubmitted(semester,subject){
    const key=submittedKey(semester,subject);if(!key)return;
    const set=loadSubmitted();set.add(key);safeSessionSet(SOA_PORTAL_CONFIG.SUBMITTED_KEY,JSON.stringify(Array.from(set)));
  }
  function unmarkSubmitted(semester,subject){
    const key=submittedKey(semester,subject);if(!key)return;
    const set=loadSubmitted();set.delete(key);safeSessionSet(SOA_PORTAL_CONFIG.SUBMITTED_KEY,JSON.stringify(Array.from(set)));
  }

  /* Log Out or a login in another tab counts here too */
  window.addEventListener('storage',event=>{
    if(event.key!==KEEP_KEY)return;
    if(!event.newValue){if(token)clearLocal();return}
    const kept=recall();
    if(kept&&kept.student&&kept.token!==token){token=String(kept.token);keep=String(kept.keep||'');student=personOf(kept.student);clearApplications();syncStudentAuthUi()}
  });

  return{
    renew,restore,login,logout,submitSOA,cancelSOA,refreshApplications,
    current,token:()=>token,isAuthenticated,matchesStudent,isSubmitted,markSubmitted,unmarkSubmitted,
    findApplication,getApplications:()=>applications.slice(),getApplicationsCurrentSemester:()=>applicationsCurrentSemester
  };
})();

function syncStudentAuthUi(){
  PhotoStudio.sync();
  const account=StudentPortalAuth.current();
  const logged=StudentPortalAuth.isAuthenticated();
  const title=$('generalStudentLoginTitle');
  const description=$('generalStudentLoginText');
  const item=$('generalStudentLoginItem');
  if(item)item.classList.toggle('is-authenticated',logged);
  if(title)title.textContent=logged?'GAKUSEI SESSION':'LOGIN AS GAKUSEI';
  if(description)description.textContent=logged
    ?((account&&account.name?account.name:'Authenticated Gakusei')+' • '+(account&&account.id?account.id:'')+' • '+(SOAAccessControl.isOpen()?'SOA access open':'SOA access closed'))
    :'Authenticate your ID to access eligible SOA requests';

  const form=$('studentLoginForm');
  const view=$('studentSessionView');
  if(form)form.classList.toggle('hidden',logged);
  if(view)view.classList.toggle('hidden',!logged);
  if(logged&&account){
    text('studentSessionName',account.name||'GAKUSEI');
    text('studentSessionId',account.id||'');
  }
  syncGeneralLogoutOption();

}

function syncGeneralLogoutOption(){
  const item=$('generalLogoutItem');
  const title=$('generalLogoutTitle');
  const description=$('generalLogoutText');
  if(!item)return;
  const studentActive=StudentPortalAuth.isAuthenticated();
  const adminActive=AcademicPublicationControl.isAdmin();
  const visible=studentActive||adminActive;
  item.classList.toggle('hidden',!visible);
  PhotoStudio.sync();
  if(title)title.textContent='LOG OUT';
  if(description){
    description.textContent=studentActive&&adminActive
      ?'End Admin and Gakusei authenticated sessions'
      :studentActive
        ?'End the active Gakusei session'
        :AcademicPublicationControl.isDeveloper()?'End the active Developer session':'End the active Administrator session';
  }
  PhoneApp.renderAccount();
}

async function logoutFromGeneralMenu(){
  closeGeneralMenu();
  const studentActive=StudentPortalAuth.isAuthenticated();
  const adminActive=AcademicPublicationControl.isAdmin(),developerActive=AcademicPublicationControl.isDeveloper();
  const wasOwnRecord=studentActive&&StudentPortalAuth.matchesStudent(currentStudentId);

  if(studentActive){
    try{await StudentPortalAuth.logout()}catch(error){}
    closeStudentLoginModal();
  }

  if(adminActive){
    AcademicPublicationControl.logout();
    AdminDesk.clear();
    closeAdminPanel();
    const panel=$('adminHomePanel');
    if(panel)panel.classList.add('hidden');
  }

  updateAdminAccessButton();
  syncStudentAuthUi();
  syncGeneralLogoutOption();

  if(currentStudentId&&wasOwnRecord){
    setStatus('Gakusei session ended. Removing SOA actions...');
    fetchStudent(currentStudentId,true);
  }else if(studentActive&&adminActive){
    setStatus('Administrator and Gakusei sessions ended.');
  }else if(studentActive){
    setStatus(currentStudentId?'Gakusei session ended.':'');
  }else if(adminActive){
    setStatus(developerActive?'Developer session ended.':'Administrator session ended.');
  }
}

function setPasswordVisibilityState(inputId,button,visible){
  const input=$(inputId);
  if(!input)return;
  input.type=visible?'text':'password';
  if(button){
    button.classList.toggle('is-visible',Boolean(visible));
    button.setAttribute('aria-pressed',visible?'true':'false');
    button.setAttribute('aria-label',visible?'Hide password':'Show password');
  }
}

function togglePasswordVisibility(inputId,button){
  const input=$(inputId);
  if(!input)return;
  setPasswordVisibilityState(inputId,button,input.type==='password');
}

function resetPasswordVisibility(inputId){
  const input=$(inputId);
  if(!input)return;
  const scope=input.parentElement;
  const button=scope?scope.querySelector('.passwordVisibilityButton'):null;
  setPasswordVisibilityState(inputId,button,false);
}

function openStudentLoginFromGeneralMenu(){
  closeGeneralMenu();
  syncStudentAuthUi();
  const modal=$('studentLoginModal');if(!modal)return;
  const idInput=$('studentLoginIdInput');
  const current=StudentPortalAuth.current();
  if(!StudentPortalAuth.isAuthenticated()&&idInput){
    const suggested=String(currentStudentId||($('idInput')&&$('idInput').value)||'').trim();
    if(suggested)idInput.value=suggested;
  }
  modal.classList.remove('hidden');
  document.body.classList.add('student-login-open');
  requestAnimationFrame(()=>{
    if(StudentPortalAuth.isAuthenticated())return;
    const target=$('studentLoginIdInput');if(target)target.focus();
  });
}

function closeStudentLoginModal(){
  const modal=$('studentLoginModal');if(modal)modal.classList.add('hidden');
  document.body.classList.remove('student-login-open');
  resetPasswordVisibility('studentLoginPasswordInput');
  const message=$('studentLoginMessage');if(message){message.textContent='';message.className='studentLoginMessage'}
}

async function studentLogin(event){
  if(event)event.preventDefault();
  const idInput=$('studentLoginIdInput');
  const passwordInput=$('studentLoginPasswordInput');
  const button=$('studentLoginSubmitButton');
  const message=$('studentLoginMessage');
  const studentId=idInput?String(idInput.value||'').trim():'';
  const password=passwordInput?String(passwordInput.value||''):'';
  if(!studentId||!password){
    if(message){message.textContent='Enter both Gakusei ID and password.';message.className='studentLoginMessage error'}
    return;
  }
  if(button){button.disabled=true;button.textContent='AUTHENTICATING...'}
  if(message){message.textContent='Authenticating with MAHOUTOKORO...';message.className='studentLoginMessage'}
  try{
    const result=await StudentPortalAuth.login(studentId,password);
    const account=StudentPortalAuth.current();
    const ownStudentId=String(account&&account.id||studentId||'').trim();

    if(passwordInput)passwordInput.value='';
    if(message){message.textContent=result.message||'Login successful.';message.className='studentLoginMessage success'}
    syncStudentAuthUi();

    /*
     * V125: successful Gakusei login goes straight to that student's own
     * database. Do not add an extra SOA access refresh wait before opening
     * the main student page.
     */
    closeStudentLoginModal();
    if($('idInput'))$('idInput').value=ownStudentId;
    setStatus('Gakusei authenticated. Loading your database...');
    SOAAccessControl.refresh(true).catch(()=>{});

    if(ownStudentId){
      fetchStudent(ownStudentId,false);
    }
  }catch(error){
    if(message){message.textContent=error&&error.message?error.message:'Login failed.';message.className='studentLoginMessage error'}
  }finally{
    if(button){button.disabled=false;button.textContent='LOGIN'}
  }
}

async function studentLogout(){
  const wasOwnRecord=StudentPortalAuth.matchesStudent(currentStudentId);
  await StudentPortalAuth.logout();
  closeStudentLoginModal();
  if(currentStudentId&&wasOwnRecord){
    setStatus('Gakusei session ended. Removing SOA actions...');
    fetchStudent(currentStudentId,true);
  }else{
    setStatus(currentStudentId?'Gakusei session ended.':'');
  }
}

function soaCanonicalGradeFromKanjiMark(mark){
  const source=String(mark==null?'':mark).normalize('NFKC').trim();
  if(!source)return'';
  const ascii=source.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  const token=ascii.replace(/[\s\/\\()（）\[\]{}・·:：|_]+/g,'');

  /* Exact C / 良 (Ryō) family only. C+, C-, etc. are intentionally excluded. */
  if(['C','良','RYO','良RYO','C良','CRYO','C良RYO'].includes(token))return'C';

  /* Exact D / 可 (Ka) family only. D+, D-, etc. are intentionally excluded. */
  if(['D','可','KA','可KA','D可','DKA','D可KA'].includes(token))return'D';

  return'';
}

function isSOAEligibleKanjiMark(mark){
  return Boolean(soaCanonicalGradeFromKanjiMark(mark));
}

function isSOAPromotedRecord(record){
  const status=String(record&&record.gradeStatus||'').normalize('NFKC').toUpperCase().replace(/\s+/g,' ').trim();
  return /\bPROMOTED\b/.test(status);
}

function isSOARetainedRecord(record){
  const status=String(record&&record.gradeStatus||'').normalize('NFKC').toUpperCase().replace(/\s+/g,' ').trim();
  return /\bRETAINED\b/.test(status);
}

function createSOARetainedNotice(mobile){
  const notice=document.createElement('div');
  notice.className=mobile?'m112SoaRetainedNotice':'soaRetainedNotice';
  notice.textContent=SiteText.get('soa.retained');
  return notice;
}

function soaSemesterForRecord(record){
  return String(record&&record.sheetName||record&&record.semesterTitle||'').trim();
}

function soaGradeScoreFromMark(mark){
  const text=String(mark==null?'':mark).normalize('NFKC').toUpperCase().trim();
  if(!text)return null;
  const letter=text.match(/(?:^|[^A-Z])([ABCD])([+\-])?(?:$|[^A-Z])/);
  if(letter){
    const base={A:40,B:30,C:20,D:10}[letter[1]];
    return base+(letter[2]==='+'?2:letter[2]==='-'?-2:0);
  }
  const canonical=soaCanonicalGradeFromKanjiMark(text);
  return canonical==='C'?20:canonical==='D'?10:null;
}

function isSOAPassedApplicationWithSubject(application,subject){
  if(!application)return false;
  if(String(application.status||'').toUpperCase()==='PASSED')return true;
  const original=soaGradeScoreFromMark(application.originalMark);
  const current=soaGradeScoreFromMark(subject&&subject.kanjiMark);
  return original!==null&&current!==null&&current>original;
}

function createSOAPassedStatus(application,subject,mobile){
  const status=document.createElement('div');
  status.className=mobile?'m115SoaPassedStatus':'soaPassedStatus';
  const liveMark=String(subject&&subject.kanjiMark||'').trim();
  const mark=liveMark||String(application&&application.currentMark||'-').trim()||'-';
  status.textContent='PASSED SOA. MARK UPGRADED TO '+mark;
  status.setAttribute('aria-label','Passed SOA. Mark upgraded to '+mark);
  return status;
}

function syncSOAActionButton(button,record,subject){
  if(!button)return;
  const semester=soaSemesterForRecord(record);
  const subjectName=String(subject&&subject.name||'').trim();
  const application=StudentPortalAuth.findApplication(semester,subjectName);
  const already=Boolean(application)||StudentPortalAuth.isSubmitted(semester,subjectName);
  const open=SOAAccessControl.isOpen();

  button.classList.remove('is-loading','is-submitted','is-cancel','is-closed');
  button.disabled=false;
  button.onclick=null;

  if(application&&isSOAPassedApplicationWithSubject(application,subject)){
    button.textContent='PASSED SOA';
    button.classList.add('is-submitted');
    button.disabled=true;
    return;
  }

  if(already){
    button.textContent='CANCEL APPLY';
    button.classList.add('is-submitted','is-cancel');
    button.setAttribute('aria-label','Cancel SOA application for '+(subjectName||'this subject'));
    button.onclick=()=>cancelSOAFromAcademic(record,subject,button);
    return;
  }

  if(!open){
    button.textContent='SOA CLOSED';
    button.classList.add('is-closed');
    button.disabled=true;
    button.setAttribute('aria-label','SOA application access is closed by Administrator');
    return;
  }

  button.textContent='APPLY SOA';
  button.setAttribute('aria-label','Apply SOA for '+(subjectName||'this subject'));
  button.onclick=()=>submitSOAFromAcademic(record,subject,button);
}

function createSOAActionCell(record,subject,mobile){
  const cell=document.createElement('div');
  cell.className=mobile?'m111SoaActionCell':'soaActionCell';
  if(!StudentPortalAuth.matchesStudent(currentStudentId)||!isSOAPromotedRecord(record))return cell;

  const semester=soaSemesterForRecord(record);
  const subjectName=String(subject&&subject.name||'').trim();
  const application=StudentPortalAuth.findApplication(semester,subjectName);

  if(application&&isSOAPassedApplicationWithSubject(application,subject)){
    cell.appendChild(createSOAPassedStatus(application,subject,mobile));
    return cell;
  }

  if(!application&&!isSOAEligibleKanjiMark(subject&&subject.kanjiMark))return cell;

  const button=document.createElement('button');
  button.type='button';
  button.className=mobile?'m111SoaButton':'soaButton';
  syncSOAActionButton(button,record,subject);
  cell.appendChild(button);
  return cell;
}

async function submitSOAFromAcademic(record,subject,button){
  if(!StudentPortalAuth.matchesStudent(currentStudentId)){
    setStatus('SOA is available only on the authenticated Gakusei record.');return;
  }
  if(!isSOAPromotedRecord(record)){
    setStatus(isSOARetainedRecord(record)?'This semester is RETAINED, so SOA is not available.':'SOA is available only for a PROMOTED semester.');return;
  }

  /*
   * V125: do not add a second API wait before the actual APPLY request.
   * When access state is already known CLOSED, block immediately. Otherwise
   * submit directly; the backend still enforces the global SOA gate.
   */
  if(SOAAccessControl.isLoaded()&&!SOAAccessControl.isOpen()){
    syncSOAActionButton(button,record,subject);
    setStatus('APPLY SOA access is currently CLOSED by Administrator.');
    return;
  }

  const semester=soaSemesterForRecord(record);
  const visibleMark=String(subject&&subject.kanjiMark||'').trim();
  const originalMark=soaCanonicalGradeFromKanjiMark(visibleMark);
  const subjectName=String(subject&&subject.name||'').trim();
  if(!originalMark)return;
  if(button){button.disabled=true;button.classList.add('is-loading');button.textContent='SENDING...'}
  setStatus('Submitting SOA request...');
  try{
    const result=await StudentPortalAuth.submitSOA({soaSemester:semester,originalMark,subject:subjectName});
    if(result&&(result.success||result.duplicate)){
      /*
       * StudentPortalAuth already records the successful request locally from
       * the server response, so CANCEL APPLY appears immediately without
       * waiting for a second API call.
       */
      syncSOAActionButton(button,record,subject);
      setStatus(
        result.message||
        (result.duplicate?'SOA has already been submitted for this subject.':'SOA request submitted successfully.')
      );
      return;
    }
    throw new Error(result&&result.message?result.message:'SOA request could not be submitted.');
  }catch(error){
    const errorText=String(error&&error.message?error.message:error||'');
    const uncertain=/timed out|failed to fetch|network|load failed/i.test(errorText);

    if(uncertain&&button){
      /*
       * A timed-out browser response can occur after Apps Script already wrote
       * OUTPUT. Keep the button in a verification state instead of instantly
       * reverting to APPLY SOA, then reconcile with the server in background.
       */
      button.disabled=true;
      button.classList.add('is-loading');
      button.textContent='CHECKING...';
      setStatus('SOA response is taking longer than expected. Verifying the submission...');

      StudentPortalAuth.refreshApplications(true).then(()=>{
        if(StudentPortalAuth.findApplication(semester,subjectName)){
          syncSOAActionButton(button,record,subject);
          setStatus('SOA request submitted successfully.');
        }else{
          syncSOAActionButton(button,record,subject);
          setStatus('SOA request could not be confirmed. Please try APPLY SOA again.');
        }
      }).catch(()=>{
        syncSOAActionButton(button,record,subject);
        setStatus('SOA request could not be confirmed. Please try APPLY SOA again.');
      });
      return;
    }

    syncSOAActionButton(button,record,subject);
    setStatus('SOA error: '+errorText);
  }
}

async function cancelSOAFromAcademic(record,subject,button){
  if(!StudentPortalAuth.matchesStudent(currentStudentId)){
    setStatus('SOA cancellation is available only on the authenticated Gakusei record.');return;
  }
  const semester=soaSemesterForRecord(record);
  const subjectName=String(subject&&subject.name||'').trim();
  if(!semester||!subjectName)return;

  const application=StudentPortalAuth.findApplication(semester,subjectName);
  if(application&&isSOAPassedApplicationWithSubject(application,subject)){
    setStatus('PASSED SOA cannot be cancelled because the Academic Record mark has already been upgraded.');
    return;
  }

  if(button){button.disabled=true;button.classList.add('is-loading');button.textContent='CANCELLING...'}
  setStatus('Cancelling SOA request...');
  try{
    const result=await StudentPortalAuth.cancelSOA({soaSemester:semester,subject:subjectName});
    if(!result||result.success===false)throw new Error(result&&result.message?result.message:'SOA cancellation failed.');
    StudentPortalAuth.unmarkSubmitted(semester,subjectName);
    syncSOAActionButton(button,record,subject);
    setStatus(result.message||'SOA application cancelled and removed from OUTPUT.');
  }catch(error){
    syncSOAActionButton(button,record,subject);
    setStatus('SOA cancellation error: '+(error&&error.message?error.message:error));
  }
}


    function safeSessionGet(key){try{return window.sessionStorage?sessionStorage.getItem(key):null}catch(error){return null}}
    function safeSessionSet(key,value){try{if(window.sessionStorage)sessionStorage.setItem(key,String(value))}catch(error){}}
    function safeSessionRemove(key){try{if(window.sessionStorage)sessionStorage.removeItem(key)}catch(error){}}
    function safeReplaceUrl(url){try{history.replaceState({},'',url)}catch(error){}}
    const PROMOTION_LOGO_DATA_URL='data:image/png;base64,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';

    /* V161 — the main Mahoutokoro crest no longer depends on Google Drive.
       Every <img> that points at the header logo file is switched to the
       embedded copy, so the logo shows instantly even when Drive blocks,
       rate-limits or slowly answers thumbnail requests. */
    const MAIN_LOGO_DRIVE_ID='1cdbjaAkcEI3KodOgpCNbtEL-K5VQm7pK';
    function useEmbeddedMainLogo(root){
      try{
        const scope=root&&root.querySelectorAll?root:document;
        const list=scope.tagName==='IMG'?[scope]:scope.querySelectorAll('img[src*="'+MAIN_LOGO_DRIVE_ID+'"]');
        list.forEach(img=>{
          if(!img||img.tagName!=='IMG')return;
          const src=img.getAttribute('src')||'';
          if(src.indexOf(MAIN_LOGO_DRIVE_ID)===-1)return;
          img.removeAttribute('srcset');
          img.setAttribute('src',PROMOTION_LOGO_DATA_URL);
          img.dataset.mainLogo='embedded';
        });
      }catch(error){}
    }
    useEmbeddedMainLogo(document);
    /* V161 — a Drive image that is still failing is hidden instead of showing
       the browser's broken-image icon; it reappears as soon as a retry loads. */
    document.addEventListener('error',event=>{
      const img=event.target;
      if(img&&img.tagName==='IMG'&&/drive\.google|googleusercontent/.test(img.currentSrc||img.src||''))img.dataset.imgBroken='1';
    },true);
    document.addEventListener('load',event=>{
      const img=event.target;
      if(img&&img.tagName==='IMG'&&img.dataset&&img.dataset.imgBroken)delete img.dataset.imgBroken;
    },true);
    try{
      new MutationObserver(records=>{
        records.forEach(record=>{
          if(record.type==='attributes'){useEmbeddedMainLogo(record.target);return}
          record.addedNodes.forEach(node=>{if(node&&node.nodeType===1)useEmbeddedMainLogo(node)});
        });
      }).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
    }catch(error){}
    const $=id=>document.getElementById(id);

    /* =====================================================
       V171 — THE PHONE APP
       Phones get their own screens instead of a narrowed desktop page: the
       front gate, search, the full ranking, the registers, the account page and
       the student record. One screen is shown at a time. Longer lists open as
       a page on top; the phone's Back button always closes the top layer.
       ===================================================== */
    const PhoneApp=(()=>{
      const query=window.matchMedia('(max-width: 768px)');
      const SCREENS=['home','ranking','registers','account'];
      const HOUSES=[['kosei','Kōsei'],['tsukiyomi','Tsukiyomi'],['yamiyo','Yamiyo']];
      const RECENT_KEY='mahoutokoroRecentRecords';
      const CREDIT='<footer class="apCredit"><span>Developed by <b>Ryoumen Shō</b></span></footer>';
      const scroll={};
      let screen='home',from='home',studentOpen=false,rankHouse='all',search='',finding=false,alumni=null,alumniState='idle',rosterError='';

      const isPhone=()=>Boolean(query.matches);
      const screenOf=name=>document.querySelector('[data-ap-screen="'+name+'"]');
      const active=()=>studentOpen?'student':screen;
      const houseOf=row=>gpDormClass(row&&(row.dormCode||row.dormTheme||row.asrama)||'').slice(5);
      const roster=()=>gpRankingData&&Array.isArray(gpRankingData.rows)?gpRankingData.rows:null;
      const known=value=>{const v=String(value==null?'':value).trim();return v&&!/^[-–—]$/.test(v)?v:''};
      const fold=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();

      /* writes a block only when it changed, so a silent refresh never flickers */
      function put(element,html){
        if(!element||element.apHtml===html)return false;
        element.apHtml=html;
        element.innerHTML=html;
        bindGradImages(element);
        return true;
      }

      function store(action,value){
        try{
          if(action==='set')localStorage.setItem(RECENT_KEY,JSON.stringify(value));
          else return JSON.parse(localStorage.getItem(RECENT_KEY)||'[]');
        }catch(error){}
        return [];
      }

      /* ---------- screens ---------- */
      function paint(){
        const name=active();
        document.body.dataset.app=name;
        SCREENS.concat('student').forEach(item=>{screenOf(item).hidden=item!==name});
      }

      function go(name){
        const next=SCREENS.includes(name)?name:'home';
        stopFind(true);
        if(studentOpen)goHome();
        closePages();
        scroll[screen]=window.scrollY;
        /* the account can be opened from the ranking; Back returns there */
        if(next==='account'&&screen==='ranking')from='ranking';
        else if(next!==screen)from='home';
        const same=next===screen;
        screen=next;
        paint();
        render(next);
        window.scrollTo(0,same||next!=='home'&&next!=='ranking'?0:scroll[next]||0);
        syncGuard();
      }
      function back(){go(screen!=='home'&&from!==screen?from:'home')}

      function render(name){
        if(name==='home')renderHome();
        else if(name==='ranking')renderRanking();
        else if(name==='account')renderAccount();
      }

      function openRanking(house){rankHouse=house||'all';scroll.ranking=0;go('ranking')}
      function openRegisters(section){go('registers');PhoneRegisters.show(section)}

      /* ---------- roster (the same rows the GP ranking uses) ---------- */
      function rosterChanged(error){
        if(!isPhone())return;
        rosterError=error||'';
        renderHome();
        if(screen!=='home')render(screen);
        renderFind();
      }

      async function loadAlumni(){
        if(alumniState==='loading'||alumniState==='ready')return;
        alumniState='loading';
        const data=await GakuseiDataService.getGraduatedGakusei().catch(()=>null);
        if(data&&data.success){
          alumni=[];
          (data.waves||[]).forEach(wave=>wave.rows.forEach(row=>alumni.push(Object.assign({alumni:true},row))));
          alumniState='ready';
        }else alumniState='error';
        renderFind();
      }

      const photosOf=row=>row.photoUrls&&row.photoUrls.length?row.photoUrls:[row.photoUrl].filter(Boolean);
      /* Drive thumbnails are requested in the size that is actually shown */
      const sized=(urls,width)=>uniqueImageUrls(urls).map(url=>String(url).replace(/([?&]sz=w|=w)\d+/g,'$1'+width));
      /* one address per house, so a long list loads each crest only once */
      const crests={};
      function crestOf(row){
        const house=houseOf(row),own=row.crestUrls&&row.crestUrls.length?row.crestUrls:row.dormLogoUrls||[];
        if(!crests[house]&&own.length)crests[house]=sized(own,120);
        return crests[house]||[];
      }
      function frame(row,width){
        const crest=crestOf(row);
        return '<span class="apPhoto dorm-'+houseOf(row)+'"><b aria-hidden="true">'+escapeHtml((known(row.namaLatin)||'?').charAt(0))+'</b>'+gradImage(sized(photosOf(row),width||160),'')+
          (crest.length?'<span class="gradCrest apCrest" aria-hidden="true">'+gradImage(crest,'')+'</span>':'')+'</span>';
      }
      const openAttr=row=>' data-open-student="'+escapeHtml(row.nomorId||'')+'"';

      /* one student as a line: round photo, name, one quiet line, one value */
      function rowHtml(row,options){
        const o=options||{};
        const parts=[known(row.namaKanji)?'<b lang="ja">'+escapeHtml(row.namaKanji)+'</b>':''].concat((o.line||[row.nomorId]).map(known).filter(Boolean).map(value=>'<i>'+escapeHtml(value)+'</i>')).join('');
        return '<li><button type="button" class="apRow'+(o.rank?' has-rank dorm-'+houseOf(row):'')+'"'+openAttr(row)+'>'+
          (o.rank?'<span class="apNo'+(o.rank<=3?' is-'+o.rank:'')+'">'+escapeHtml(o.rank)+'</span>':'')+frame(row,160)+
          '<span class="apWho"><strong>'+escapeHtml(row.namaLatin||'-')+'</strong>'+(parts?'<em>'+parts+'</em>':'')+(o.note?'<em>'+o.note+'</em>':'')+'</span>'+
          (o.right?'<span class="apEnd'+(o.tone?' '+o.tone:'')+'">'+o.right+'</span>':'')+'</button></li>';
      }
      const listHtml=(rows,options)=>'<ol class="apRows">'+rows.map(row=>rowHtml(row,options?options(row):null)).join('')+'</ol>';

      const skeleton=(kind,count)=>'<div class="apSkeleton is-'+kind+'" aria-hidden="true">'+'<i></i>'.repeat(count)+'</div>';
      const notice=(message,action)=>'<div class="apNotice"><p>'+escapeHtml(message)+'</p>'+(action?'<button type="button" class="apButton" onclick="'+action+'">Try again</button>':'')+'</div>';
      const rosterNotice=()=>notice(rosterError,'loadCurrentGpRanking(false)');
      const chipsHtml=(items,current,action)=>items.map(([key,label,house])=>'<button type="button" aria-pressed="'+(key===current)+'" class="'+(house?'dorm-'+house+' ':'')+(key===current?'is-on':'')+'" onclick="PhoneApp.'+action+'(\''+key+'\')">'+label+'</button>').join('');

      /* ---------- Home: the gate ---------- */
      function renderHome(){
        const rows=roster(),box=$('apHomeBody');
        const houses='<button type="button" class="apHead apHeadGo" onclick="PhoneRoster.open(\'all\')"><h2>'+escapeHtml(SiteText.get('home.allTitle'))+'</h2><i aria-hidden="true"></i></button><div class="apHouses">'+HOUSES.map(([key,label])=>'<button type="button" class="dorm-'+key+'" onclick="PhoneRoster.open(\''+key+'\')"><span>'+label+'</span></button>').join('')+'</div>';
        const head='<div class="apHead"><h2>'+escapeHtml(SiteText.get('home.topTitle'))+'</h2>'+(rows&&rows.length?'<button type="button" class="apLink" onclick="PhoneApp.ranking()">Full ranking</button>':'')+'</div>';
        if(!rows){put(box,head+(rosterError?rosterNotice():skeleton('podium',3))+houses);return}
        const podium=[1,0,2].filter(index=>rows[index]).map(index=>{
          const row=rows[index];
          return '<button type="button" class="apStep is-'+(index+1)+'"'+openAttr(row)+'><span class="apRing">'+frame(row,index?240:320)+'<i>'+escapeHtml(row.rank)+'</i></span>'+
            '<strong>'+escapeHtml(row.namaLatin||'-')+'</strong><em>'+phoneFigure(row.totalGpLabel||'0GP','GP')+'</em></button>';
        }).join('');
        put(box,head+(podium?'<div class="apPodium">'+podium+'</div>':'<p class="apEmpty">No student point totals were found for the current semester.</p>')+houses);
      }

      /* ---------- Search ----------
         The bar stays where it is and the suggestions open under it: the records
         opened last, then everything that matches while typing. On the ranking,
         where the bar is at the bottom, the same box opens at the top. */
      const FIND_RECENT=5,FIND_MOST=40;
      function openSearch(){
        if(screen!=='home')$('apFindHost').appendChild($('apFindBox'));
        $('apSearchInput').focus();
      }
      function startFind(){
        if(finding||!isPhone())return;
        finding=true;
        document.body.classList.add('is-finding');
        $('apFind').hidden=$('apFindShade').hidden=false;
        if(alumniState==='idle'||alumniState==='error')loadAlumni();
        renderFind();
        fitFind();
        syncGuard();
      }
      /* quiet: something else opens right away and takes care of the Back button */
      function stopFind(quiet){
        if(!finding)return;
        finding=false;
        search='';
        const input=$('apSearchInput'),box=$('apFindBox'),gate=screenOf('home').querySelector('.apGate');
        input.value='';
        input.blur();
        document.body.classList.remove('is-finding');
        $('apFind').hidden=$('apFindShade').hidden=$('apSearchClear').hidden=true;
        if(box.parentElement!==gate)gate.appendChild(box);
        if(!quiet)syncGuard();
      }
      /* the suggestions end above the keyboard */
      function fitFind(){
        if(!finding)return;
        const view=window.visualViewport,end=view?view.offsetTop+view.height:window.innerHeight;
        $('apFind').style.setProperty('--find-room',Math.max(150,Math.round(end-$('apFindBox').getBoundingClientRect().top-70))+'px');
      }

      const everyone=()=>(roster()||[]).concat(alumni||[]);
      const wordsOf=()=>fold(search).split(' ').filter(Boolean);
      function matches(){
        const words=wordsOf(),whole=fold(search);
        const place=row=>{const name=fold(row.namaLatin);return name.startsWith(whole)||fold(row.nomorId).startsWith(whole)?0:name.split(' ').some(part=>part.startsWith(words[0]))?1:2};
        return everyone().filter(row=>{
          const hay=fold([row.namaLatin,row.namaKanji,row.nomorId,row.usernameX].join(' '));
          return words.every(word=>hay.includes(word));
        }).map(row=>[place(row),fold(row.namaLatin),row]).sort((a,b)=>a[0]-b[0]||a[1].localeCompare(b[1])||String(a[2].nomorId).localeCompare(String(b[2].nomorId))).map(item=>item[2]);
      }
      /* the letters that were typed stand out; "ryo" also finds "Ryō" */
      function lit(value){
        const letters=Array.from(String(value||'')),on=[],at=[];
        let plain='';
        letters.forEach((letter,index)=>{const part=letter.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();for(let i=0;i<part.length;i++)at.push(index);plain+=part});
        wordsOf().forEach(word=>{const from=plain.indexOf(word);if(from>=0)for(let i=0;i<word.length;i++)on[at[from+i]]=true});
        return letters.map((letter,index)=>(on[index]&&!on[index-1]?'<mark>':'')+escapeHtml(letter)+(on[index]&&!on[index+1]?'</mark>':'')).join('');
      }
      function findRow(row,recent){
        const kanji=known(row.namaKanji),user=known(row.usernameX),name=row.namaLatin||'-';
        const byUser=user&&search&&wordsOf().some(word=>fold(user).includes(word)&&!fold([name,kanji,row.nomorId].join(' ')).includes(word));
        return '<li><button type="button" class="apRow"'+openAttr(row)+'>'+frame(row,160)+
          '<span class="apWho"><strong>'+lit(name)+'</strong><em>'+(kanji?'<b lang="ja">'+lit(kanji)+'</b>':'')+'<i>'+lit(row.nomorId)+'</i>'+(byUser?'<i>'+lit(user)+'</i>':'')+'</em></span>'+
          (!recent&&row.alumni?'<span class="apEnd">Alumni</span>':'')+'</button>'+
          (recent?'<button type="button" class="apForget" data-forget="'+escapeHtml(row.nomorId)+'" aria-label="Remove '+escapeHtml(name)+' from the recent searches"></button>':'')+'</li>';
      }
      const recentRows=()=>store('get').filter(item=>item&&item.nomorId).slice(0,FIND_RECENT).map(item=>everyone().find(row=>fold(row.nomorId)===fold(item.nomorId))||item);
      function findHtml(){
        if(!search){
          const recent=recentRows();
          return recent.length
            ?'<div class="apFindHead"><h2>Recent searches</h2><button type="button" class="apLink" data-forget="">Clear</button></div><ol class="apRows">'+recent.map(row=>findRow(row,true)).join('')+'</ol>'
            :'<p class="apFindHint">Type a name, kanji, Gakusei ID or X username.</p>';
        }
        const found=matches();
        if(found.length)return '<div class="apFindHead"><h2 aria-live="polite">'+found.length+(found.length===1?' match':' matches')+'</h2></div><ol class="apRows">'+found.slice(0,FIND_MOST).map(row=>findRow(row)).join('')+'</ol>';
        if(!roster()&&!rosterError||alumniState==='loading')return skeleton('rows',3);
        /* anything that looks like an ID can always be opened directly */
        return /\d/.test(search)&&search.length>=4
          ?'<button type="button" class="apDirect" onclick="PhoneApp.submitSearch()"><span>Open Gakusei ID</span><strong>'+escapeHtml(search.toUpperCase())+'</strong></button>'
          :'<p class="apFindHint">No name or ID matches “'+escapeHtml(search)+'”.</p>';
      }
      function renderFind(){
        if(!finding)return;
        $('apSearchClear').hidden=!search;
        if(put($('apFind'),findHtml()))$('apFind').scrollTop=0;
      }
      /* Enter opens the first suggestion, or the ID as it was typed */
      function submitSearch(){
        if(!search){$('apSearchInput').focus();return}
        const first=matches()[0],target=first?first.nomorId:/\d/.test(search)?search:'';
        if(target)openStudentFromRanking(target);
      }
      function forget(id){
        store('set',id?store('get').filter(item=>item&&item.nomorId!==id):[]);
        renderFind();
      }

      /* ---------- Full ranking ---------- */
      function renderRanking(){
        const rows=roster(),box=$('apRankingBody');
        put($('apRankChips'),chipsHtml([['all','All']].concat(HOUSES.map(([key,label])=>[key,label,key])),rankHouse,'filterRanking'));
        if(!rows){put(box,rosterError?rosterNotice():skeleton('rows',9));return}
        const shown=rankHouse==='all'?rows:rows.filter(row=>houseOf(row)===rankHouse);
        put(box,'<p class="apPeriod">'+phonePeriodHtml(gpRankingData.semesterTitle)+'</p>'+
          (shown.length?listHtml(shown,row=>({rank:row.rank,right:phoneFigure(row.totalGpLabel||'0GP','GP')})):'<p class="apEmpty">No student point totals were found for the current semester.</p>')+
          '<p class="apFine">Updated '+escapeHtml(gpRankingData.generatedAt||'-')+'. '+escapeHtml(SiteText.get('ranking.text'))+'</p>');
      }
      function filterRanking(key){rankHouse=key;renderRanking();window.scrollTo(0,0)}

      /* ---------- Account ---------- */
      function renderAccount(){
        const box=$('apAccountBody');
        if(!box||!isPhone())return;
        const signedIn=StudentPortalAuth.isAuthenticated();
        const account=StudentPortalAuth.current()||{};
        const admin=AcademicPublicationControl.isAdmin();
        text('apMenuAccount',signedIn||admin?'Account':'Login');
        put(box,
          '<div class="apCard apPass'+(signedIn?' is-signed':'')+'">'+
            '<span class="apSeal" lang="ja" aria-hidden="true">'+(signedIn?'認':'徒')+'</span>'+
            '<div><h2>'+(signedIn?escapeHtml(account.name||'Gakusei'):'Gakusei session')+'</h2>'+
            '<p>'+(signedIn?escapeHtml(account.id||'')+(SOAAccessControl.isOpen()?' · SOA applications are open':' · SOA applications are closed'):escapeHtml(SiteText.get('login.account')))+'</p></div>'+
            (signedIn
              ?'<button type="button" class="apButton is-gold" data-open-student="'+escapeHtml(account.id||'')+'">Open my record</button>'
              :'<button type="button" class="apButton is-gold" onclick="openStudentLoginFromGeneralMenu()">Login as Gakusei</button>')+
          '</div>'+
          '<div class="apCard apLines">'+
            (signedIn&&GakuseiDataService.ownPhotosReady()?'<button type="button" onclick="PhotoStudio.openMine()"><strong>'+escapeHtml(SiteText.get('photo.title'))+'</strong><em>Choose the photo on your record</em></button>':'')+
            (signedIn?'<button type="button" onclick="openStudentLoginFromGeneralMenu()"><strong>Session details</strong><em>What this session can do</em></button>':'')+
            '<button type="button" onclick="openAdminFromGeneralMenu()"><strong>'+(AcademicPublicationControl.isDeveloper()?'Developer':admin?'Admin':'Login as Admin')+'</strong><em>'+(admin?AdminDesk.summary()||'Academic Records and SOA requests':'For administrators and the developer')+'</em></button>'+
            (signedIn||admin?'<button type="button" class="is-danger" onclick="logoutFromGeneralMenu()"><strong>Log out</strong><em>End the active session</em></button>':'')+
          '</div>');
      }

      /* the strip on the home page is for desktops only */
      function placeAdminPanel(){
        if($('adminHomePanel'))syncAdminHomePanel();
      }

      /* ---------- pages and sheets that open on top ---------- */
      const pages=[];
      const visiblePage=()=>pages.length&&!pages[pages.length-1].element.hidden?pages[pages.length-1]:null;
      function layer(element,extra){
        const entry=Object.assign({element,source:document.activeElement,student:studentOpen},extra);
        pages.push(entry);
        $('apPages').appendChild(element);
        document.body.classList.add('has-page');
        element.focus({preventScroll:true});
        syncGuard();
        return entry;
      }
      /* {title, sub, className, html, mount(body)} */
      function openPage(options){
        const element=document.createElement('section');
        element.className='apPage'+(options.className?' '+options.className:'');
        element.tabIndex=-1;
        element.setAttribute('role','dialog');
        element.setAttribute('aria-modal','true');
        element.setAttribute('aria-label',options.title);
        element.innerHTML='<header class="apBar"><button class="apBack" type="button" aria-label="Back"></button><h1>'+escapeHtml(options.title)+'</h1></header>'+
          '<div class="apPageBody">'+(options.sub?'<p class="apSub">'+options.sub+'</p>':'')+(options.html||'')+'</div>'+CREDIT;
        if(isYear(options.title))element.querySelector('h1').lang='ja';
        element.querySelector('.apBack').addEventListener('click',closePage);
        bindGradImages(element);
        if(options.mount)options.mount(element.querySelector('.apPageBody'),element);
        layer(element);
        return element;
      }
      /* a short list to choose from: items [{value,label,note,on}] */
      function openSheet(title,items,pick){
        const element=document.createElement('div');
        element.className='apSheet';
        element.tabIndex=-1;
        element.setAttribute('role','dialog');
        element.setAttribute('aria-modal','true');
        element.setAttribute('aria-label',title);
        element.innerHTML='<div class="apSheetBox"><h2>'+escapeHtml(title)+'</h2><div class="apSheetList">'+items.map((item,index)=>
          '<button type="button" data-pick="'+index+'" aria-pressed="'+Boolean(item.on)+'" class="'+(item.on?'is-on':'')+'"><strong>'+escapeHtml(item.label)+'</strong>'+(item.note?'<em>'+escapeHtml(item.note)+'</em>':'')+'</button>').join('')+'</div></div>';
        element.addEventListener('click',event=>{
          const button=event.target.closest('[data-pick]');
          if(!button&&event.target.closest('.apSheetBox'))return;
          closePage();
          if(button)pick(items[Number(button.dataset.pick)].value);
        });
        layer(element);
        const on=element.querySelector('.is-on');
        if(on)on.scrollIntoView({block:'nearest'});
      }
      function drop(entry){
        const index=pages.indexOf(entry);
        if(index<0)return;
        pages.splice(index,1);
        entry.element.remove();
        document.body.classList.toggle('has-page',Boolean(visiblePage()));
      }
      function closePage(){
        const entry=visiblePage();
        if(!entry)return;
        drop(entry);
        if(entry.source&&entry.source.isConnected)entry.source.focus({preventScroll:true});
        syncGuard();
      }
      function closePages(){pages.slice().forEach(drop)}

      /* ---------- student record ---------- */
      function find(id){
        const key=fold(id);
        return (roster()||[]).concat(alumni||[],PhoneRegisters.rows(),GakuseiRoster.rows(),store('get')).find(row=>fold(row.nomorId)===key)||null;
      }

      function studentOpening(id){
        if(!isPhone())return;
        stopFind(true);
        if(!studentOpen){
          scroll[screen]=window.scrollY;
          /* a list stays where it was and returns when the record is closed */
          pages.forEach(entry=>{entry.kept=[entry.element].concat(Array.from(entry.element.querySelectorAll('[data-keep-scroll]'))).map(item=>[item,item.scrollTop]);entry.element.hidden=true});
        }else pages.filter(entry=>entry.student).forEach(drop);
        studentOpen=true;
        document.body.classList.remove('has-page');
        const row=find(id);
        if(row)applyTheme(houseOf(row));
        renderPhoneHead(row?{namaLatin:row.namaLatin,namaKanji:row.namaKanji,nomorId:row.nomorId,rank:row.alumni?'':row.studentRank,x:row.usernameXLink,photo:photosOf(row),logo:row.crestUrls||row.dormLogoUrls||[],theme:houseOf(row)}:{nomorId:id},true);
        phoneRecordWaiting();
        paint();
        window.scrollTo(0,0);
        syncGuard();
      }

      function studentReady(data,house){
        if(!isPhone())return;
        studentOpen=true;
        paint();
        const entry={nomorId:data.nomorId,namaLatin:data.namaLatin,namaKanji:data.namaKanji,dormCode:house&&(house.code||house.theme)||'',photoUrls:sized(mediaImageUrls(data.foto),400).slice(0,3)};
        store('set',[entry].concat(store('get').filter(item=>item&&item.nomorId!==data.nomorId)).slice(0,8));
        syncGuard();
      }

      function studentFailed(){
        if(!isPhone()||!studentOpen)return;
        const message=$('statusLine').textContent;
        goHome();
        setStatus(message);
      }

      /* called at the end of goHome(): back to where the record was opened from */
      function studentClosed(){
        if(!studentOpen)return;
        pages.filter(entry=>entry.student).forEach(drop);
        studentOpen=false;
        paint();
        render(screen);
        window.scrollTo(0,scroll[screen]||0);
        pages.forEach(entry=>{entry.element.hidden=false;(entry.kept||[]).forEach(([item,top])=>{item.scrollTop=top})});
        document.body.classList.toggle('has-page',Boolean(visiblePage()));
        syncGuard();
      }

      /* ---------- the phone's own Back button / gesture ---------- */
      let guarded=false,ignorePop=false;
      function topLayer(){
        const open=id=>{const element=$(id);return element&&!element.classList.contains('hidden')};
        if(open('documentReviewModal'))return closeDocumentReview;
        if(open('devotedFileModal'))return closeDevotedStudentFile;
        if(finding)return()=>stopFind();
        if(visiblePage())return closePage;
        if(open('studentLoginModal'))return closeStudentLoginModal;
        if(open('adminModal'))return closeAdminPanel;
        if(studentOpen)return goHome;
        if(screen!=='home')return back;
        return null;
      }
      function syncGuard(){
        if(!isPhone())return;
        const open=Boolean(topLayer());
        if(open&&!guarded){try{history.pushState({mahoutokoroApp:1},'');guarded=true}catch(error){}}
        else if(!open&&guarded){guarded=false;ignorePop=true;try{history.back()}catch(error){ignorePop=false}}
      }
      function onPop(){
        if(ignorePop){
          ignorePop=false;
          const url=new URL(location.href);
          if(!currentStudentId&&url.searchParams.has('id')){url.searchParams.delete('id');safeReplaceUrl(url)}
          return;
        }
        if(!isPhone()||!guarded)return;
        guarded=false;
        const close=topLayer();
        if(close)close();
        syncGuard();
      }

      function init(){
        placeAdminPanel();
        paint();
        render('home');
        renderAccount();
        const input=$('apSearchInput'),box=$('apFind');
        input.addEventListener('focus',startFind);
        input.addEventListener('input',()=>{search=input.value.trim();renderFind()});
        $('apSearchClear').addEventListener('click',()=>{input.value='';search='';renderFind();input.focus()});
        /* a tap on a suggestion leaves the keyboard open until something opens */
        $('apFindBox').addEventListener('mousedown',event=>{if(event.target!==input)event.preventDefault()});
        box.addEventListener('click',event=>{const button=event.target.closest('[data-forget]');if(button)forget(button.dataset.forget)});
        $('apFindShade').addEventListener('click',()=>stopFind());
        if(window.visualViewport)['resize','scroll'].forEach(type=>window.visualViewport.addEventListener(type,fitFind));
        window.addEventListener('resize',fitFind);
        /* the name moves into the bar once the name on the card has scrolled away */
        if(window.IntersectionObserver)new IntersectionObserver(entries=>{
          const entry=entries[entries.length-1];
          $('apStudent').classList.toggle('is-past',!entry.isIntersecting&&entry.boundingClientRect.height>0&&entry.boundingClientRect.top<100);
        },{rootMargin:'-56px 0px 0px 0px'}).observe($('asName'));
        /* the bar is clear over the house header and turns solid on scroll */
        if(window.IntersectionObserver)new IntersectionObserver(entries=>{
          const entry=entries[entries.length-1];
          $('apStudent').classList.toggle('is-scrolled',!entry.isIntersecting&&entry.boundingClientRect.top<0);
        }).observe($('asTop'));
        $('asTranscript').addEventListener('click',()=>downloadTranscript($('asTranscript')));
        if(isPhone())try{history.scrollRestoration='manual'}catch(error){}
        window.addEventListener('popstate',onPop);
        document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;if(finding)stopFind();else if(visiblePage())closePage()});
        const watch=new MutationObserver(syncGuard);
        ['documentReviewModal','devotedFileModal','studentLoginModal','adminModal'].forEach(id=>{
          const element=$(id);if(element)watch.observe(element,{attributes:true,attributeFilter:['class']});
        });
        query.addEventListener('change',()=>{
          placeAdminPanel();
          stopFind(true);
          if(isPhone()){
            closePromotionRecap();closeGraduatedGakusei();
            studentOpen=Boolean(currentStudentId);
            render(screen);renderAccount();
          }else closePages();
          paint();
        });
      }

      return{init,go,back,search:openSearch,submitSearch,filterRanking,repaint:()=>{if(isPhone())render(screen)},ranking:openRanking,registers:openRegisters,renderAccount,rosterChanged,
        studentOpening,studentReady,studentFailed,studentClosed,syncGuard,closeStudent:()=>goHome(),
        page:openPage,sheet:openSheet,layer,credit:CREDIT,closePage,list:listHtml,put,skeleton,notice,isPhone,photo:frame,sized,known,houseOf};
    })();
    window.PhoneApp=PhoneApp;

    /* The record is one page on phones; this keeps the calls of the shared code. */
    const MobileSwipeApp={init:()=>PhoneApp.init(),sync:()=>true,to:()=>true,reset:()=>'overview',next:()=>{},previous:()=>{},isActive:PhoneApp.isPhone,isMobile:PhoneApp.isPhone,getCurrent:()=>'overview'};
    window.MahoutokoroMobileDetails=MobileSwipeApp;
    window.matchMedia('(max-width: 768px)').addEventListener('change',()=>{
      if(currentStudentId)applyGraduatedLayout($('resultGrid').classList.contains('graduatedLayout'));
      if(window.DormMascotTour)window.DormMascotTour.refresh();
    });

    window.addEventListener('load',()=>{
      if(RecordLink.active){RecordLink.start();return}
      renderDecorations('front');

      $('idInput').addEventListener('keydown',e=>{
        if(e.key==='Enter')searchGakusei();
      });
      $('documentReviewModal').addEventListener('click',e=>{
        if(e.target===$('documentReviewModal'))closeDocumentReview();
      });

      $('promotionModal').addEventListener('click',e=>{
        if(e.target===$('promotionModal'))closePromotionRecap();
      });

      $('adminModal').addEventListener('click',e=>{
        if(e.target===$('adminModal'))closeAdminPanel();
      });

      document.addEventListener('click',e=>{
        const menu=$('generalMenu');
        if(menu&&!menu.contains(e.target))closeGeneralMenu();
      });

      window.addEventListener('keydown',e=>{
        if(e.key!=='Escape')return;
        closeGeneralMenu();
        if(!$('documentReviewModal').classList.contains('hidden'))closeDocumentReview();
        else if(!$('promotionModal').classList.contains('hidden'))closePromotionRecap();
        else if(!$('adminModal').classList.contains('hidden'))closeAdminPanel();
      });

      MobileSwipeApp.init();
      SiteText.onChange(()=>{PhoneApp.repaint();PhotoStudio.sync()});
      SiteText.start();
      GakuseiDataService.loadOwnPhotos().then(()=>{PhotoStudio.sync();PhoneApp.renderAccount()});
      AcademicPublicationControl.ready().then(()=>syncAdminHomePanel()).catch(()=>syncAdminHomePanel());

      const q=new URLSearchParams(location.search);
      const initial=q.get('id')||safeSessionGet('lastGakuseiId')||'';
      if(initial){
        $('idInput').value=initial;
        searchGakusei();
      }else{
        showHomeRanking();
        loadCurrentGpRanking(false);
        startGpRankingRefresh();
      }
      syncMobileNavFromPage();
      window.addEventListener('resize',syncMobileNavFromPage,{passive:true});
    });

    function goHome(){
      academicLoadToken++;
      currentStudentId='';
      currentAcademicReady=false;

      if(refreshTimer){clearInterval(refreshTimer);refreshTimer=null}
      closeGeneralMenu();
      closePromotionRecap();
      if(!$('documentReviewModal').classList.contains('hidden'))closeDocumentReview();

      safeSessionRemove('lastGakuseiId');
      const url=new URL(location.href);url.searchParams.delete('id');safeReplaceUrl(url);

      $('idInput').value='';
      $('resultSection').classList.add('hidden');
      ['asTiles','asJourney'].forEach(id=>{$(id).innerHTML='';$(id).apHtml=null});
      document.body.classList.add('front-mode');
      hideDormMascot();
      applyTheme('front');
      setStatus('');
      showHomeRanking();
      loadCurrentGpRanking(false);
      startGpRankingRefresh();
      syncAdminHomePanel();
      if(PhoneApp.isPhone())PhoneApp.studentClosed();
      else window.scrollTo({top:0,behavior:'smooth'});
    }



    /* =====================================================
       V65 NATIVE MOBILE APP NAVIGATION
       Desktop behavior stays untouched; these helpers only
       coordinate scrolling and the mobile bottom navigation.
       ===================================================== */
    function isPremiumMobileViewport(){
      return window.matchMedia&&window.matchMedia('(max-width: 768px)').matches;
    }

    function setMobileNavState(name){
      document.querySelectorAll('[data-mobile-nav]').forEach(button=>{
        const active=button.getAttribute('data-mobile-nav')===name;
        button.classList.toggle('is-active',active);
        if(active)button.setAttribute('aria-current','page');
        else button.removeAttribute('aria-current');
      });
    }

    function mobileScrollToElement(element,focusTarget){
      if(!element)return;
      const top=Math.max(0,window.scrollY+element.getBoundingClientRect().top-14);
      window.scrollTo({top,behavior:'smooth'});
      if(focusTarget){
        window.setTimeout(()=>{
          try{focusTarget.focus({preventScroll:true})}catch(error){focusTarget.focus()}
        },420);
      }
    }

    
function mobileNavigate(destination){
  const target=String(destination||'home').toLowerCase();

  if(!isPremiumMobileViewport()){
    if(target==='home')goHome();
    else if(target==='ranking')mobileScrollToElement($('gpRankingSection'));
    else if(target==='search')mobileScrollToElement(document.querySelector('.hero'),$('idInput'));
    else if(target==='academic')mobileScrollToElement($('academicCardPanel'));
    else if(target==='profile')mobileScrollToElement($('studentProfilePanel'));
    return;
  }

  if(target==='home'){setMobileNavState('home');goHome();return}
  if(target==='ranking'){
    setMobileNavState('ranking');
    mobileScrollToElement($('gpRankingSection'));
    return;
  }
  if(target==='search'){
    setMobileNavState('search');
    mobileScrollToElement(document.querySelector('.hero'),$('idInput'));
    return;
  }
  if(target==='profile'){
    if(currentStudentId&&!$('resultSection').classList.contains('hidden')){
      setMobileNavState('profile');
      const summary=$('apStudent');
      mobileScrollToElement(summary&&!summary.classList.contains('hidden')?summary:$('studentProfilePanel'));
    }else{
      setMobileNavState('search');
      mobileScrollToElement(document.querySelector('.hero'),$('idInput'));
      setStatus('Search a Gakusei ID to open the student profile.');
    }
    return;
  }
  if(target==='academic'){
    if(currentStudentId&&!$('resultSection').classList.contains('hidden')){
      setMobileNavState('academic');
      if(MobileSwipeApp.isActive())MobileSwipeApp.to('academic');
      else mobileScrollToElement($('academicCardPanel'));
    }else{
      setMobileNavState('search');
      mobileScrollToElement(document.querySelector('.hero'),$('idInput'));
      setStatus('Search a Gakusei ID to open Academic Records.');
    }
  }
}
    function syncMobileNavFromPage(){
      if(MobileSwipeApp.isActive())MobileSwipeApp.sync();
      if(!isPremiumMobileViewport())return;
      if(currentStudentId&&!$('resultSection').classList.contains('hidden'))setMobileNavState('profile');
      else setMobileNavState('home');
    }

    function showHomeRanking(){
      ['gpRankingSection','gakuseiRoster'].forEach(id=>{const section=$(id);if(section)section.classList.remove('hidden')});
    }

    function hideHomeRanking(){
      ['gpRankingSection','gakuseiRoster'].forEach(id=>{const section=$(id);if(section)section.classList.add('hidden')});
    }

    async function loadCurrentGpRanking(silent){
      if(currentStudentId)return;
      const token=++gpRankingLoadToken;
      const content=$('gpRankingContent');

      if(!silent&&content){
        content.innerHTML='<div class="gpRankingLoading"><span></span><span></span><span></span> Loading current GP ranking...</div>';
      }
      text('gpRankingUpdated',silent?'Synchronizing live point data...':'Synchronizing point data...');

      try{
        const data=await GakuseiDataService.getCurrentGpRanking();
        if(token!==gpRankingLoadToken||currentStudentId)return;
        renderCurrentGpRanking(data);
      }catch(error){
        if(token!==gpRankingLoadToken||currentStudentId)return;
        PhoneApp.rosterChanged(String(error.message||error));
        if(content)content.innerHTML='<div class="empty">'+escapeHtml(error.message||error)+'</div>';
        text('gpRankingUpdated','Unable to synchronize ranking.');
      }
      /* the student list reuses the table the ranking has just loaded */
      GakuseiRoster.refreshHome();
    }

    

let gpRankingData=null;
const phoneRankingQuery=window.matchMedia('(max-width: 768px)');
phoneRankingQuery.addEventListener('change',()=>{
  if(gpRankingData&&!currentStudentId)renderCurrentGpRanking(gpRankingData);
});

function renderCurrentGpRanking(data){
  const content=$('gpRankingContent');
  if(!content)return;

  if(!data||!data.success){
    const message=data&&data.message||'Unable to load GP ranking.';
    content.innerHTML='<div class="empty">'+escapeHtml(message)+'</div>';
    text('gpRankingSemester','CURRENT SEMESTER');
    text('gpRankingUpdated','Ranking unavailable.');
    PhoneApp.rosterChanged(message);
    return;
  }

  gpRankingData=data;
  if(phoneRankingQuery.matches){PhoneApp.rosterChanged('');return}
  text('gpRankingSemester',data.semesterTitle||'CURRENT SEMESTER');
  text('gpRankingUpdated','Live update: '+(data.generatedAt||'-')+' • '+Number(data.totalStudents||0)+' students');

  const rows=Array.isArray(data.rows)?data.rows:[];
  if(!rows.length){
    content.innerHTML='<div class="empty">No student point totals were found for the current semester.</div>';
    return;
  }

  let html='<div class="gpArena">';
  rows.forEach((row,index)=>{
    const dormClass=gpDormClass(row.dormCode||row.dormTheme||'');
    /* V169 — the podium goes by position, so students who share a rank (equal
       GP) no longer land in the same podium cell on top of each other. */
    const topClass=index===0?' isChampion':index<3?' isElite':'';
    const usernameLabel=escapeHtml(row.usernameX||'-');
    const username=row.usernameXLink
      ? '<a href="'+escapeHtml(row.usernameXLink)+'" target="_blank" rel="noopener">'+usernameLabel+'</a>'
      : usernameLabel;

    html+=
      '<article class="gpRankCard '+dormClass+topClass+'">'+
        '<div class="gpRankLeft">'+
          '<div class="gpRankNo">#'+escapeHtml(row.rank||'-')+'</div>'+
          gpAvatarHtml(row)+
        '</div>'+
        '<div class="gpRankBody">'+
          '<div class="gpRankTopline">'+
            '<span class="gpRankHouse">'+escapeHtml((row.dormCode||row.dormName||'HOUSE')+'')+'</span>'+
            '<span class="gpRankId">'+escapeHtml(row.nomorId||'-')+'</span>'+
          '</div>'+
          '<button class="gpRankNameButton" type="button" data-student-id="'+escapeHtml(row.nomorId||'')+'">'+escapeHtml(row.namaLatin||'-')+'</button>'+
          '<div class="gpRankKanji jp">'+escapeHtml(row.namaKanji||'-')+'</div>'+
          '<div class="gpRankUsername">'+username+'</div>'+
        '</div>'+
        '<div class="gpRankScore">'+
          '<div class="gpRankScoreLabel">TOTAL GP</div>'+
          '<div class="gpRankScoreValue">'+escapeHtml(row.totalGpLabel||'0GP')+'</div>'+
        '</div>'+
      '</article>';
  });
  html+='</div>';
  content.innerHTML=html;

  content.querySelectorAll('.gpRankNameButton').forEach(button=>{
    button.addEventListener('click',()=>openStudentFromRanking(button.dataset.studentId||''));
  });
  enhanceGpRankingPhotos(content);
}

function gpDormClass(value){
  const valueText=String(value||'').toUpperCase();
  if(valueText.includes('KOSEI')||valueText.includes('KŌSEI')||valueText.includes('KSI'))return 'dorm-kosei';
  if(valueText.includes('TSUKIYOMI')||valueText.includes('TSY'))return 'dorm-tsukiyomi';
  if(valueText.includes('YAMIYO')||valueText.includes('YMY'))return 'dorm-yamiyo';
  return 'dorm-unknown';
}

function gpAvatarHtml(row){
  const photoUrls=uniqueImageUrls([
    ...(Array.isArray(row.photoUrls)?row.photoUrls:[]),
    row.photoUrl
  ]);
  const dormLogoUrls=uniqueImageUrls([
    ...(Array.isArray(row.dormLogoUrls)?row.dormLogoUrls:[]),
    row.dormLogoUrl
  ]);
  const firstPhoto=photoUrls[0]||'';
  const firstLogo=dormLogoUrls[0]||'';
  const encodedPhotos=encodeURIComponent(JSON.stringify(photoUrls));
  const isMobileRanking=Boolean(window.matchMedia&&window.matchMedia('(max-width: 768px)').matches);
  const mobileFallbackCrest=firstLogo
    ? '<span class="gpRankMobileFallbackCrest" aria-hidden="true"><img src="'+escapeHtml(cache(firstLogo))+'" alt="" referrerpolicy="no-referrer"></span>'
    : '';

  if(firstPhoto){
    return '<div class="gpRankAvatar" data-dorm="'+escapeHtml(row.dormCode||'')+'">'+
      '<div class="gpRankAvatarGlow"></div>'+ 
      (firstLogo?'<img class="gpRankHouseWatermark" src="'+escapeHtml(cache(firstLogo))+'" alt="" aria-hidden="true" referrerpolicy="no-referrer">':'')+
      '<div class="gpRankAvatarFrame">'+
        '<img class="gpRankAvatarImage" src="'+escapeHtml(cache(firstPhoto))+'" data-photo-candidates="'+escapeHtml(encodedPhotos)+'" alt="'+escapeHtml(row.namaLatin||'Student photo')+'" loading="lazy" referrerpolicy="no-referrer">'+
        mobileFallbackCrest+
      '</div>'+ 
      (firstLogo?'<span class="gpRankHouseBadge"><img src="'+escapeHtml(cache(firstLogo))+'" alt="'+escapeHtml((row.dormName||row.dormCode||'House')+' emblem')+'" referrerpolicy="no-referrer"></span>':'')+
    '</div>';
  }

  if(isMobileRanking){
    return '<div class="gpRankAvatar isFallback" data-dorm="'+escapeHtml(row.dormCode||'')+'">'+
      '<div class="gpRankAvatarGlow"></div>'+ 
      '<div class="gpRankAvatarFrame">'+
        mobileFallbackCrest+
        (!firstLogo?'<span class="gpRankFallbackInitial">'+(escapeHtml((row.namaLatin||'?').trim().charAt(0)||'?'))+'</span>':'')+
      '</div>'+ 
    '</div>';
  }

  /* Desktop fallback markup deliberately remains identical to the source version. */
  return '<div class="gpRankAvatar isFallback" data-dorm="'+escapeHtml(row.dormCode||'')+'">'+
    '<div class="gpRankAvatarGlow"></div>'+ 
    (firstLogo?'<img class="gpRankHouseWatermark" src="'+escapeHtml(cache(firstLogo))+'" alt="" aria-hidden="true" referrerpolicy="no-referrer">':'')+
    '<div class="gpRankAvatarFrame">'+
      mobileFallbackCrest+
      '<span>'+(escapeHtml((row.namaLatin||'?').trim().charAt(0)||'?'))+'</span>'+
    '</div>'+ 
    (firstLogo?'<span class="gpRankHouseBadge"><img src="'+escapeHtml(cache(firstLogo))+'" alt="'+escapeHtml((row.dormName||row.dormCode||'House')+' emblem')+'" referrerpolicy="no-referrer"></span>':'')+
  '</div>';
}
/* V160 — recap helpers: student links + expand/collapse toolbar. */
function recapStudentLink(studentId,label){
  const id=String(studentId==null?'':studentId).trim();
  const text=escapeHtml(label==null||label===''?'-':label);
  if(!id||id==='-')return text;
  return '<button type="button" class="recapStudentLink" data-open-student="'+escapeHtml(id)+'" title="Open Gakusei database">'+text+'</button>';
}

function recapToolbarHtml(groupCount){
  if(!groupCount)return '';
  return '<div class="recapToolbar">'+
    '<span class="recapToolbarHint">Tap a Nensei to open its list</span>'+
    '<div class="recapToolbarButtons">'+
      '<button type="button" data-recap-toggle="open">EXPAND ALL</button>'+
      '<button type="button" data-recap-toggle="close">COLLAPSE ALL</button>'+
    '</div>'+
  '</div>';
}

function openStudentFromRecap(studentId){
  const id=String(studentId||'').trim();
  if(!id)return;
  try{closePromotionRecap()}catch(error){}
  try{closeGraduatedGakusei()}catch(error){}
  try{closeAdminPanel()}catch(error){}
  try{closeGeneralMenu()}catch(error){}
  openStudentFromRanking(id);
  if(!PhoneApp.isPhone())window.scrollTo({top:0,behavior:'smooth'});
}

document.addEventListener('click',event=>{
  const link=event.target&&event.target.closest?event.target.closest('[data-open-student]'):null;
  if(link){
    event.preventDefault();
    openStudentFromRecap(link.getAttribute('data-open-student'));
    return;
  }
  const toggle=event.target&&event.target.closest?event.target.closest('[data-recap-toggle]'):null;
  if(toggle){
    const scope=toggle.closest('#promotionContent,#graduatedContent')||document;
    const open=toggle.getAttribute('data-recap-toggle')==='open';
    scope.querySelectorAll('details.recapGroup,details.gradWave').forEach(item=>{item.open=open});
  }
});

function openStudentFromRanking(studentId){
  const normalized=String(studentId||'').trim();
  if(!normalized)return;
  $('idInput').value=normalized;
  fetchStudent(normalized,false);
  if(!MobileSwipeApp.isActive())window.scrollTo({top:0,behavior:'smooth'});
}

function enhanceGpRankingPhotos(container){
  if(!container)return;
  container.querySelectorAll('.gpRankAvatarImage').forEach(displayImage=>{
    let candidates=[];
    try{
      candidates=JSON.parse(decodeURIComponent(displayImage.dataset.photoCandidates||''));
    }catch(error){
      candidates=[];
    }
    candidates=uniqueImageUrls(candidates);
    if(!candidates.length)return;

    let index=0;
    displayImage.classList.remove('gpBackgroundRemoved','gpWhiteBlendFallback');
    displayImage.onerror=()=>{
      index+=1;
      if(index<candidates.length){
        displayImage.src=cache(candidates[index]);
      }else{
        displayImage.onerror=null;
        if(window.matchMedia&&window.matchMedia('(max-width: 768px)').matches){
          const avatar=displayImage.closest('.gpRankAvatar');
          if(avatar){
            avatar.classList.add('isPhotoUnavailable');
            displayImage.style.display='none';
            const externalBadge=avatar.querySelector(':scope > .gpRankHouseBadge');
            if(externalBadge)externalBadge.remove();
          }
        }
      }
    };
  });
}


function removeWhiteRankingBackground(image){
  try{
    if(!image||!image.naturalWidth||!image.naturalHeight)return '';

    /*
     * Crop terlebih dahulu ke bentuk persegi dengan aturan yang sama persis
     * seperti foto profil: cover, posisi 50% 17%, lalu zoom 1.17. Dengan begitu
     * hasil ranking konsisten dan tidak berubah-ubah mengikuti rasio file asli.
     */
    const outputSize=520;
    const canvas=document.createElement('canvas');
    canvas.width=outputSize;
    canvas.height=outputSize;
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)return '';

    const zoom=1.17;
    const baseScale=Math.max(outputSize/image.naturalWidth,outputSize/image.naturalHeight);
    const scale=baseScale*zoom;
    const drawWidth=image.naturalWidth*scale;
    const drawHeight=image.naturalHeight*scale;
    const positionX=.5;
    const positionY=.17;
    const drawX=(outputSize-drawWidth)*positionX;
    const drawY=(outputSize-drawHeight)*positionY;
    context.drawImage(image,drawX,drawY,drawWidth,drawHeight);

    const frame=context.getImageData(0,0,outputSize,outputSize);
    const pixels=frame.data;
    const visited=new Uint8Array(outputSize*outputSize);
    const queue=[];
    let head=0;
    let removed=0;

    const backgroundLike=(pixelIndex,edge)=>{
      const offset=pixelIndex*4;
      const red=pixels[offset];
      const green=pixels[offset+1];
      const blue=pixels[offset+2];
      const max=Math.max(red,green,blue);
      const min=Math.min(red,green,blue);
      const brightness=(red+green+blue)/3;
      const saturation=max===0?0:(max-min)/max;
      return edge
        ? brightness>=228&&saturation<=.2
        : brightness>=214&&saturation<=.25;
    };

    const enqueue=(x,y,edge=false)=>{
      if(x<0||y<0||x>=outputSize||y>=outputSize)return;
      const pixelIndex=y*outputSize+x;
      if(visited[pixelIndex]||!backgroundLike(pixelIndex,edge))return;
      visited[pixelIndex]=1;
      queue.push(pixelIndex);
    };

    for(let x=0;x<outputSize;x++){
      enqueue(x,0,true);
      enqueue(x,outputSize-1,true);
    }
    for(let y=1;y<outputSize-1;y++){
      enqueue(0,y,true);
      enqueue(outputSize-1,y,true);
    }

    while(head<queue.length){
      const pixelIndex=queue[head++];
      const x=pixelIndex%outputSize;
      const y=Math.floor(pixelIndex/outputSize);
      const offset=pixelIndex*4;
      const brightness=(pixels[offset]+pixels[offset+1]+pixels[offset+2])/3;
      const originalAlpha=pixels[offset+3];
      const alphaFactor=Math.max(0,Math.min(1,(238-brightness)/24));
      pixels[offset+3]=Math.round(originalAlpha*alphaFactor);
      if(pixels[offset+3]<originalAlpha)removed+=1;

      enqueue(x-1,y);
      enqueue(x+1,y);
      enqueue(x,y-1);
      enqueue(x,y+1);
    }

    if(removed<Math.max(32,outputSize*outputSize*.008))return '';
    context.putImageData(frame,0,0);
    return canvas.toDataURL('image/png');
  }catch(error){
    return '';
  }
}

function startGpRankingRefresh(){
      stopGpRankingRefresh();
      gpRankingTimer=setInterval(()=>{
        if(document.hidden)return;
        if(!currentStudentId){
          loadCurrentGpRanking(true);
        }
      },AUTO_REFRESH_MS);
    }

    function stopGpRankingRefresh(){
      if(gpRankingTimer){
        clearInterval(gpRankingTimer);
        gpRankingTimer=null;
      }
    }

    function searchGakusei(){const id=$('idInput').value.trim();if(!id){setStatus('Type your Gakusei ID number...');return}fetchStudent(id,false)}
    async function fetchStudent(id,silent){
      const requestToken=++academicLoadToken;

      if(!silent){
        currentAcademicReady=false;
        $('searchButton').disabled=true;
        $('resultSection').classList.add('hidden');
        setStatus('Loading main student data...');
        PhoneApp.studentOpening(id);
      }

      try{
        const response=await GakuseiDataService.getStudentData(id);
        if(requestToken!==academicLoadToken)return;
        const rendered=renderStudent(response,silent);
        if(!rendered){if(!silent)PhoneApp.studentFailed();return}

        if(!silent||!currentAcademicReady){
          showAcademicLoading();
        }else{
          markAcademicRefreshing();
        }

        /*
         * Tidak di-await: halaman utama sudah tampil, sedangkan data A.R.
         * dilanjutkan di background dengan loader khusus.
         */
        academicLoadPromise=loadAcademicRecordsAsync(response.data.nomorId,requestToken,silent);
      }catch(error){
        if(!silent){
          $('searchButton').disabled=false;
        }
        setStatus('Error: '+(error.message||error));
        if(!silent)PhoneApp.studentFailed();
      }
    }

    function renderStudent(response,silent){
      $('searchButton').disabled=false;
      if(!response||!response.success){setStatus(response&&response.message?response.message:'Student not found.');return false}

      const d=response.data||{};
      const dorm=d.asrama||{};
      const status=d.status||{};

      stopGpRankingRefresh();
      hideHomeRanking();
      document.body.classList.remove('front-mode');
      applyTheme(dorm.theme);

      text('studentName',d.namaLatin||'-');
      text('studentKanji',d.namaKanji||'-');
      text('studentId',d.nomorId||'-');
      text('currentGrade',gakuseiYear(d.tingkatKelas||'-'));
      text('birthDate',d.isGraduated?(d.tanggalLahir||''):(d.tanggalLahir||'-'));
      text('financeBalance',d.isGraduated?(d.financeBalance||''):(d.financeBalance||'-'));
      renderX(d.usernameX,d.usernameXLink);
      renderBadges(status,d.rank);
      renderPhoto(d.foto);
      renderDorm(dorm);
      renderDormMascot(dorm);
      if(!silent)MobileSwipeApp.reset('overview');
      renderPhoneProfile(d,dorm,status);
      renderGraduatedMilestoneDates(d);

      applyGraduatedLayout(Boolean(d.isGraduated));
      if(d.isGraduated){
        renderLifeAfterGraduation(d.postGraduationId||'',Boolean(d.postGraduationResidentActive));
      }else{
        renderOccupations(d.daftarPekerjaan||[]);
      }
      renderIdCard(d.idCard,d.isGraduated);
      if(!d.isGraduated){
        renderPoints(d.studentPoint||{});
        renderMobilePoints(d.studentPoint||{});
      }else{
        renderMobilePoints(null);
      }

      $('resultSection').classList.remove('hidden');
      currentStudentId=d.nomorId||'';
      currentStudentName=d.namaLatin||'';
      safeSessionSet('lastGakuseiId',currentStudentId);
      PhotoStudio.sync();
      const url=new URL(location.href);url.searchParams.set('id',currentStudentId);safeReplaceUrl(url);

      startRefresh();
      setStatus(silent?'Main student data refreshed. Checking academic records...':'Main student data loaded. Academic records are loading...');
      if(MobileSwipeApp.isActive()){
        requestAnimationFrame(()=>{
          MobileSwipeApp.sync(true);
        });
      }
      return true;
    }

    async function loadAcademicRecordsAsync(studentId,requestToken,silent){
      try{
        const response=await GakuseiDataService.getAcademicData(studentId);

        if(
          requestToken!==academicLoadToken||
          String(studentId||'')!==String(currentStudentId||'')
        )return;

        if(!response||!response.success){
          showAcademicError(response&&response.message?response.message:'Academic Records could not be loaded.');
          return;
        }

        /*
         * V133 — always re-read the shared global publication matrix before
         * exposing Academic Records. This prevents an already-open browser
         * from continuing to use an old Admin decision.
         */
        await AcademicPublicationControl.reload();
        const publishedAcademicData=AcademicPublicationControl.filterAcademicData(response.data||{});
        renderAcademic(publishedAcademicData);
        renderMobileAcademic(publishedAcademicData);
        if(MobileSwipeApp.isActive())MobileSwipeApp.sync();
        currentAcademicReady=true;
        setStatus(silent?'Student record refreshed.':'Student data and academic records loaded.');
      }catch(error){
        if(requestToken!==academicLoadToken)return;
        showAcademicError(error.message||error);
      }
    }

    function showAcademicLoading(){
      currentAcademicReady=false;
      text('academicCount','LOADING...');
      $('transcriptButton').disabled=false;
      $('transcriptButton').textContent='PREPARE ACADEMIC RECORDS';
      $('academicRecords').innerHTML=
        '<div class="academicLoading" role="status" aria-live="polite">'+
          '<div class="academicLoadingOrb" aria-hidden="true"></div>'+
          '<div class="academicLoadingContent">'+
            '<div class="academicLoadingTitle">Loading Academic Records</div>'+
            '<div class="academicLoadingText">Synchronizing all academic records</div>'+
            '<div class="academicLoadingBars" aria-hidden="true"><span></span><span></span><span></span></div>'+
          '</div>'+
        '</div>';
      renderMobileAcademicLoading('Synchronizing all academic records');
    }

    function markAcademicRefreshing(){
      text('academicCount','CHECKING UPDATES...');
      $('transcriptButton').disabled=false;
      $('transcriptButton').textContent='VIEW ACADEMIC RECORDS';
    }

    function showAcademicError(message){
      currentAcademicReady=false;
      text('academicCount','UNAVAILABLE');
      $('transcriptButton').disabled=false;
      $('transcriptButton').textContent='RETRY ACADEMIC RECORDS';
      $('academicRecords').innerHTML='<div class="empty">'+escapeHtml(message||'Academic Records could not be loaded.')+'</div>';
      renderMobileAcademicError(message||'Academic Records could not be loaded.');
      setStatus('Academic record error: '+(message||'Unable to load.'));
    }

    function text(id,value){$(id).textContent=value==null?'':String(value)}
    /* V171 — the phone app has no header status line; loading, "not found" and
       SOA messages appear in a small toast at the bottom. */
    let phoneToastTimer=0;
    function setStatus(value){
      text('statusLine',value||'');
      const toast=$('phoneToast');
      if(!toast)return;
      const message=String(value||'');
      const routine=!message||/ready in the review window/.test(message)||/^(Loading main student data|Main student data|Student data and academic|Student record refreshed)/.test(message);
      clearTimeout(phoneToastTimer);
      if(routine){toast.classList.remove('is-shown');return}
      toast.textContent=message.replace(/^Error:\s*/,'');
      toast.classList.add('is-shown');
      if(!/^Loading /.test(message))phoneToastTimer=setTimeout(()=>toast.classList.remove('is-shown'),4800);
    }
    function renderX(username,url){const box=$('xUsername');box.innerHTML='';if(!url){box.textContent=username||'-';return}const a=document.createElement('a');a.className='xLink';a.href=url;a.target='_blank';a.rel='noopener';a.innerHTML='<span>'+escapeHtml(username||'-')+'</span><span class="xMark">𝕏</span>';box.appendChild(a)}
    function renderBadges(status,rank){const box=$('badges');box.innerHTML='';const theme=status&&status.theme==='leave'?'leave':status&&status.theme==='graduated'?'graduated':'active';box.appendChild(badge(status&&status.label||'ACTIVE',theme));box.insertAdjacentHTML('beforeend',rankBadge(rank))}
    function badge(label,cls){const e=document.createElement('span');e.className='badge '+cls;e.textContent=label;return e}
    function uniqueImageUrls(urls){return Array.from(new Set((Array.isArray(urls)?urls:[]).filter(Boolean)))}
    function loadImageFallback(img,urls,onExhausted){const candidates=uniqueImageUrls(urls);let index=0,round=0;const tryNext=()=>{if(index>=candidates.length){if(round<1&&candidates.length){/* V161 — Drive often answers 429 when many images load at once; retry the whole list once. */round++;index=0;setTimeout(tryNext,1600);return}img.onerror=null;if(typeof onExhausted==='function')onExhausted();return}img.src=cache(candidates[index++])};img.onerror=tryNext;tryNext()}
    function mediaImageUrls(media){if(!media)return[];const urls=[];if(Array.isArray(media.previewUrls))urls.push(...media.previewUrls);if(media.previewUrl)urls.push(media.previewUrl);return uniqueImageUrls(urls)}
    function renderPhoto(media){const box=$('profileAvatar');box.innerHTML='';const urls=mediaImageUrls(media);if(!urls.length){box.innerHTML='<div class="empty">NO PHOTO</div>';return}const img=new Image();img.alt='Student photo';img.referrerPolicy='no-referrer';box.appendChild(img);loadImageFallback(img,urls,()=>{box.innerHTML='<div class="empty">PHOTO UNAVAILABLE</div>'})}
    function dormMascotSvg(theme){
      if(theme==='yamiyo')return `
        <svg viewBox="0 0 140 140" role="img" aria-label="Yamiyo black fox mascot">
          <defs>
            <radialGradient id="fox93Fur" cx="32%" cy="20%" r="88%"><stop offset="0" stop-color="#51465b"/><stop offset=".26" stop-color="#211a28"/><stop offset=".68" stop-color="#0b080e"/><stop offset="1" stop-color="#020103"/></radialGradient>
            <linearGradient id="fox93Tail" x1=".12" y1=".08" x2=".88" y2=".92"><stop offset="0" stop-color="#020103"/><stop offset=".54" stop-color="#17101e"/><stop offset=".79" stop-color="#4a2a5a"/><stop offset="1" stop-color="#c18cdd"/></linearGradient>
            <linearGradient id="fox93Muzzle" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#9471a2"/><stop offset="1" stop-color="#3b2942"/></linearGradient>
            <radialGradient id="fox93Eye"><stop offset="0" stop-color="#fff"/><stop offset=".25" stop-color="#efd2ff"/><stop offset="1" stop-color="#8e42b0"/></radialGradient>
            <filter id="fox93Glow" x="-48%" y="-48%" width="196%" height="196%"><feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#000" flood-opacity=".78"/><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#9148b7" flood-opacity=".78"/></filter>
          </defs>
          <ellipse cx="71" cy="121" rx="40" ry="8" fill="#000" opacity=".36"/>
          <g filter="url(#fox93Glow)" class="mascotSvgFigure">
            <!-- very large bushy tail with pale purple fox tip -->
            <path d="M55 102C29 121 7 111 7 89 7 68 27 52 49 59c17 5 22 21 13 32-8 10-23 12-32 4-7-7-5-16 2-20 7-4 15 0 18 7-2-10-13-14-23-7-11 8-8 24 4 29 8 4 17 1 24-4Z" fill="url(#fox93Tail)" stroke="#8e58a7" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M9 82c3-12 13-21 24-24-5 7-7 15-5 23-8-2-14-1-19 1Z" fill="#b77fd0" opacity=".68"/>
            <!-- slim fox body and chest ruff -->
            <path d="M52 84c0-18 11-29 27-29 17 0 29 12 29 31 0 21-11 33-29 33S52 106 52 84Z" fill="url(#fox93Fur)"/>
            <path d="M65 79 79 91 94 79 90 108 79 117 68 108Z" fill="url(#fox93Muzzle)" opacity=".72"/>
            <!-- unmistakably tall triangular fox ears -->
            <path d="M47 49 48 12 70 40M110 49l-5-37-22 29" fill="#09070c" stroke="#9d69b4" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M53 39 54 22 65 41M101 40l-2-18-11 20" fill="#855172" opacity=".78"/>
            <!-- narrower fox skull, cheek ruffs and long pointed muzzle -->
            <path d="M47 52c5-16 18-24 32-24 17 0 31 9 35 25 3 11-1 21-9 29l-10 8-16 5-16-5-10-8c-8-8-10-19-6-30Z" fill="url(#fox93Fur)"/>
            <path d="m48 65 13 1-10 11 15-3M110 65l-13 1 10 11-15-3" fill="#16101b" stroke="#684176" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M58 64c5 15 12 26 21 32 10-6 18-17 23-32-3 20-10 33-23 36-12-3-19-16-21-36Z" fill="url(#fox93Muzzle)"/>
            <path d="M66 70c6 4 20 4 27 0l-3 11c-6 7-15 10-22 0Z" fill="#5e4262" opacity=".92"/>
            <path d="M58 57c6-4 12-4 18 0M84 57c6-4 12-4 18 0" fill="none" stroke="#7f548f" stroke-width="1.6" stroke-linecap="round"/>
            <ellipse cx="67" cy="60" rx="4.2" ry="5.3" fill="url(#fox93Eye)"/><ellipse cx="92" cy="60" rx="4.2" ry="5.3" fill="url(#fox93Eye)"/>
            <path d="M75 76h9l-4.5 5Z" fill="#e0b6df"/><path d="M73 84c4 4 9 4 13 0" fill="none" stroke="#c08bca" stroke-width="1.9" stroke-linecap="round"/>
            <!-- fox forelegs and pointed paws -->
            <path d="M64 102 60 118M75 104l-1 15M86 104l1 15M98 102l4 16" stroke="#100c13" stroke-width="8.5" stroke-linecap="round"/>
            <path d="M53 119h15M68 120h12M81 120h12M95 119h15" stroke="#a974ba" stroke-width="3.5" stroke-linecap="round"/>
          </g>
        </svg>`;
      if(theme==='tsukiyomi')return `
        <svg viewBox="0 0 140 140" role="img" aria-label="Tsukiyomi silver moon rabbit mascot">
          <defs>
            <radialGradient id="rabbitBody" cx="35%" cy="25%" r="78%"><stop offset="0" stop-color="#fff"/><stop offset=".36" stop-color="#dbe8f8"/><stop offset=".72" stop-color="#91a9c8"/><stop offset="1" stop-color="#526b8b"/></radialGradient>
            <linearGradient id="rabbitEar" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f7fbff"/><stop offset="1" stop-color="#7c9bc3"/></linearGradient>
            <radialGradient id="rabbitEye"><stop stop-color="#fff"/><stop offset=".18" stop-color="#cfe7ff"/><stop offset="1" stop-color="#4b7ac6"/></radialGradient>
            <filter id="rabbitShadow" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#001021" flood-opacity=".64"/><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#78aef2" flood-opacity=".75"/></filter>
          </defs>
          <circle cx="99" cy="35" r="23" fill="#c8dcf5" opacity=".13"/><ellipse cx="69" cy="120" rx="35" ry="8" fill="#00101f" opacity=".28"/>
          <g filter="url(#rabbitShadow)" class="mascotSvgFigure">
            <path d="M55 54C43 29 49 10 59 12c11 2 14 25 12 43Z" fill="url(#rabbitEar)"/><path d="M79 52C79 24 88 7 98 12c10 6 2 31-7 46Z" fill="url(#rabbitEar)"/>
            <path d="M58 48c-4-18-1-28 2-29 5 0 7 17 6 31Z" fill="#e6b9d5" opacity=".55"/><path d="M85 47c2-17 7-28 11-27 5 3-1 20-7 31Z" fill="#e6b9d5" opacity=".5"/>
            <ellipse cx="76" cy="89" rx="31" ry="29" fill="url(#rabbitBody)"/><circle cx="104" cy="91" r="13" fill="#eff6ff" opacity=".9"/>
            <ellipse cx="76" cy="63" rx="27" ry="24" fill="url(#rabbitBody)"/>
            <ellipse cx="67" cy="61" rx="4" ry="5" fill="url(#rabbitEye)"/><ellipse cx="86" cy="61" rx="4" ry="5" fill="url(#rabbitEye)"/>
            <path d="M75 67h4l-2 4Z" fill="#c885a8"/><path d="M71 73c4 3 8 3 12 0" fill="none" stroke="#718baa" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M61 102 57 115M90 102l4 13" stroke="#c6d6ea" stroke-width="10" stroke-linecap="round"/><path d="M52 116h15M87 116h15" stroke="#6d91bf" stroke-width="4" stroke-linecap="round"/>
          </g>
        </svg>`;
      return `
        <svg viewBox="0 0 140 140" role="img" aria-label="Kosei emerald dragon mascot">
          <defs>
            <radialGradient id="dragon93Scale" cx="31%" cy="21%" r="88%"><stop offset="0" stop-color="#b8d66f"/><stop offset=".28" stop-color="#557c34"/><stop offset=".67" stop-color="#17351f"/><stop offset="1" stop-color="#06120b"/></radialGradient>
            <linearGradient id="dragon93Belly" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#d5c878"/><stop offset="1" stop-color="#7f8a42"/></linearGradient>
            <linearGradient id="dragon93Wing" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#8fb052"/><stop offset=".52" stop-color="#31572b"/><stop offset="1" stop-color="#10261a"/></linearGradient>
            <radialGradient id="dragon93Eye"><stop offset="0" stop-color="#fffde2"/><stop offset=".25" stop-color="#ffd96e"/><stop offset="1" stop-color="#a36913"/></radialGradient>
            <filter id="dragon93Glow" x="-48%" y="-48%" width="196%" height="196%"><feDropShadow dx="0" dy="8" stdDeviation="6" flood-color="#001407" flood-opacity=".78"/><feDropShadow dx="0" dy="0" stdDeviation="5" flood-color="#e5bd55" flood-opacity=".76"/></filter>
          </defs>
          <ellipse cx="72" cy="121" rx="41" ry="8" fill="#001409" opacity=".34"/>
          <g filter="url(#dragon93Glow)" class="mascotSvgFigure">
            <!-- broad membrane wings with ribs -->
            <path d="M55 69 24 38 13 76l24-8-9 26 31-10Z" fill="url(#dragon93Wing)" stroke="#d3b654" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="m88 69 30-32 10 39-23-9 8 27-30-11Z" fill="url(#dragon93Wing)" stroke="#d3b654" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M25 41 37 68M15 75l22-7M117 40l-12 27M126 75l-21-8" fill="none" stroke="#d6be67" stroke-width="1.2" opacity=".75"/>
            <!-- curled dragon tail with spear tip -->
            <path d="M53 100c-24 7-33-8-22-20 9-10 25-6 29 5 4 12-4 24-16 29-8 3-13 1-16-3" fill="none" stroke="url(#dragon93Scale)" stroke-width="11" stroke-linecap="round"/>
            <path d="m23 107 10-3-4 10Z" fill="#d3b654" stroke="#6f7939" stroke-width="1.2"/>
            <!-- pear-shaped scaled torso and gold belly plates -->
            <path d="M50 82c0-22 13-34 29-34 17 0 31 13 31 35 0 23-12 36-31 36S50 106 50 82Z" fill="url(#dragon93Scale)"/>
            <path d="M71 67c-4 15-5 34 0 49h17c5-16 4-34 0-49Z" fill="url(#dragon93Belly)" opacity=".78"/>
            <path d="M72 76h15M70 87h18M70 98h18M72 109h14" stroke="#54662e" stroke-width="1.3" opacity=".75"/>
            <!-- horns, crest spikes and long dragon snout -->
            <path d="M55 48 46 20l20 17M98 47l12-27-22 17" fill="#d8c463" stroke="#786f36" stroke-width="1.7" stroke-linejoin="round"/>
            <path d="m63 38 4-15 9 13 6-16 8 18" fill="#315727" stroke="#d5b84f" stroke-width="1.5" stroke-linejoin="round"/>
            <path d="M48 54c5-17 18-26 33-26 17 0 31 10 34 27 2 10-2 19-9 26l-9 9-17-3-17 3-10-9c-7-7-9-17-5-27Z" fill="url(#dragon93Scale)"/>
            <path d="M61 66c5-8 12-11 20-11 9 0 18 3 23 11l4 10c-7 8-17 12-28 12-11 0-21-4-27-12Z" fill="#244a29"/>
            <path d="M57 72c8 6 38 6 47 0l-3 9c-11 7-31 7-41 0Z" fill="#547943" opacity=".86"/>
            <ellipse cx="67" cy="56" rx="4.3" ry="5.5" fill="url(#dragon93Eye)"/><ellipse cx="95" cy="56" rx="4.3" ry="5.5" fill="url(#dragon93Eye)"/>
            <ellipse cx="70" cy="72" rx="2.2" ry="1.5" fill="#07140b"/><ellipse cx="92" cy="72" rx="2.2" ry="1.5" fill="#07140b"/>
            <path d="M69 82c7 4 16 4 23 0" fill="none" stroke="#d8b84d" stroke-width="1.8" stroke-linecap="round"/>
            <!-- clawed feet -->
            <path d="M62 103 57 117M96 103l5 14" stroke="#22462a" stroke-width="11" stroke-linecap="round"/>
            <path d="M49 118h20M93 118h20" stroke="#d5b94f" stroke-width="3.5" stroke-linecap="round"/>
            <path d="m51 118-4 4m11-4-2 5m39-5-2 5m11-5 4 4" stroke="#f0d977" stroke-width="1.7" stroke-linecap="round"/>
          </g>
        </svg>`;
    }


    /* =====================================================
       V88 HOUSE MASCOT TITLE TOUR
       Smooth quadratic hops between section headings. The mascot never uses
       the student name/photo as a landing target. Sparkles are emitted into a
       fixed particle layer so they remain visibly behind the jump path.
       ===================================================== */
    window.DormMascotTour=(()=>{
      let active=false;
      let hopTimer=0;
      let refreshTimer=0;
      let poseTimer=0;
      let targetIndex=-1;
      let hopCount=0;
      let currentX=null;
      let currentY=null;
      let currentAnimation=null;
      let particleFrame=0;
      let particleToken=0;

      const poseClasses=['pose-twirl','pose-cheer','pose-spin','pose-prance'];
      const targetSelectors=[
        '#occupationSectionTitle',
        '#studentMediaTitle',
        '#studentPointPanel .sectionTitle',
        '#academicCardPanel .largeCardLabel',
        '#graduatedWideSections .lifeAfterGraduationTitle',
        '#graduatedWideSections .devotedStudentTitle',
        '#graduatedWideSections h2',
        '#graduatedWideSections h3'
      ];

      const stage=()=>$('dormMascotStage');
      const particleLayer=()=>$('dormMascotParticleLayer');
      const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
      const smooth=value=>value*value*(3-2*value);

      function isVisibleTitle(element){
        if(!element||!element.isConnected)return false;
        const style=getComputedStyle(element);
        if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)return false;
        const rect=element.getBoundingClientRect();
        if(rect.width<20||rect.height<8)return false;
        return rect.bottom>8&&rect.top<window.innerHeight-8;
      }

      /* V161 — the mascot no longer tours over the content. It perches on the
         student's profile header (sky corner of the banner on phones, beside
         the house crest on desktop), scrolls with it and fades out once the
         header leaves the screen, so it never covers data. */
      function perchElement(){
        if(document.body.classList.contains('front-mode'))return null;
        const mobile=window.innerWidth<=768;
        const element=mobile?$('apStudent'):document.querySelector('#studentProfilePanel .profileHeader');
        if(!element||element.closest('.hidden'))return null;
        const rect=element.getBoundingClientRect();
        return rect.width>40?element:null;
      }

      function perchCoordinates(element){
        const mascot=stage();
        const rect=element.getBoundingClientRect();
        const width=mascot?mascot.offsetWidth:84;
        const height=mascot?mascot.offsetHeight:96;
        if(window.innerWidth<=768){
          return{x:rect.right-width-10,y:rect.top+8};
        }
        const crest=$('dormCrest');
        const crestRect=crest?crest.getBoundingClientRect():null;
        const x=crestRect&&crestRect.width?crestRect.left-width-10:rect.right-width;
        return{x,y:rect.top+(rect.height-height)/2-4};
      }

      function perchVisible(element){
        const rect=element.getBoundingClientRect();
        const mascot=stage();
        const height=mascot?mascot.offsetHeight:96;
        return rect.bottom>height*.6+12&&rect.top<window.innerHeight-height*.6;
      }

      function syncPerch(){
        const mascot=stage();
        if(!mascot||mascot.classList.contains('hidden'))return;
        const home=perchElement();
        placeMascot(mascot);
        if(!home){mascot.classList.add('is-parked');return}
        if(window.innerWidth<=768)return;
        mascot.classList.toggle('is-parked',!perchVisible(home));
        if(currentAnimation)return;
        const point=perchCoordinates(home);
        settle(point.x,point.y);
        syncHopRange(mascot,point.x);
      }

      /* V164 — desktop: the mascot hops back and forth in the open space beside
         the crest (animation lives in CSS). The range is measured, so it never
         lands on the student's name or badges. */
      function syncHopRange(mascot,x){
        if(window.innerWidth<=768)return;
        let edge=0;
        document.querySelectorAll('#studentProfilePanel .identity .studentName,#studentProfilePanel .identity .studentKanji,#studentProfilePanel .identity .badge').forEach(element=>{
          const range=document.createRange();
          range.selectNodeContents(element);
          edge=Math.max(edge,range.getBoundingClientRect().right,element.classList.contains('badge')?element.getBoundingClientRect().right:0);
        });
        const free=edge?x-edge-18:0;
        mascot.style.setProperty('--hop-range',(free<20?0:Math.round(Math.min(free,104)))+'px');
      }

      function placeMascot(mascot){
        const slot=$('asMascot');
        const wanted=window.innerWidth<=768&&slot?slot:document.querySelector('main.shell');
        if(wanted&&mascot.parentElement!==wanted)wanted.insertBefore(mascot,wanted===slot?null:$('dormMascotParticleLayer'));
      }

      function collectTargets(){
        const home=perchElement();
        if(home)return[home];
        const seen=new Set(),result=[];
        targetSelectors.forEach(selector=>{
          document.querySelectorAll(selector).forEach(element=>{
            if(seen.has(element)||!isVisibleTitle(element))return;
            seen.add(element);
            result.push(element);
          });
        });
        return result.sort((a,b)=>{
          const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();
          return ar.top-br.top||ar.left-br.left;
        });
      }

      function overlapsPortrait(x,y,width,height){
        const portrait=$('asPhoto');
        if(!portrait||portrait.closest('.hidden'))return false;
        const rect=portrait.getBoundingClientRect();
        if(rect.width<1||rect.height<1)return false;
        const pad=10;
        return !(x+width<rect.left-pad||x>rect.right+pad||y+height<rect.top-pad||y>rect.bottom+pad);
      }

      function coordinatesFor(element){
        if(element&&element===perchElement())return perchCoordinates(element);
        const mascot=stage();
        const rect=element.getBoundingClientRect();
        const width=Math.max(72,mascot?mascot.offsetWidth:96);
        const height=Math.max(84,mascot?mascot.offsetHeight:112);
        const mobile=window.innerWidth<=768;
        const useLeft=(hopCount%2===1);
        let x;

        if(mobile){
          x=useLeft?8:window.innerWidth-width-8;
        }else{
          const leftCandidate=rect.left-width-18;
          const rightCandidate=rect.right+18;
          x=useLeft&&leftCandidate>=8?leftCandidate:rightCandidate+width<=window.innerWidth-8?rightCandidate:leftCandidate;
        }

        let y=rect.top-height*.55+((hopCount%3)-1)*10;
        if(y<8)y=rect.bottom+9;
        x=clamp(x,8,Math.max(8,window.innerWidth-width-8));
        y=clamp(y,8,Math.max(8,window.innerHeight-height-8));

        /* Never let a landing box overlap the student portrait. */
        if(overlapsPortrait(x,y,width,height)){
          const opposite=useLeft?window.innerWidth-width-8:8;
          if(!overlapsPortrait(opposite,y,width,height))x=opposite;
          else y=clamp(rect.bottom+14,8,Math.max(8,window.innerHeight-height-8));
        }
        return{x,y};
      }

      function settle(x,y){
        const mascot=stage();
        if(!mascot)return;
        currentX=x;currentY=y;
        mascot.style.transform=`translate3d(${Math.round(x)}px,${Math.round(y)}px,0)`;
      }

      function themeSparkColor(){
        const mascot=stage();
        if(!mascot)return'#d8bd86';
        if(mascot.classList.contains('mascot-yamiyo'))return'#c889ef';
        if(mascot.classList.contains('mascot-tsukiyomi'))return'#a9d6ff';
        if(mascot.classList.contains('mascot-kosei'))return'#f0cf67';
        return'#d8bd86';
      }

      function emitSpark(x,y,index=0,burst=false){
        const layer=particleLayer();
        if(!layer)return;
        const spark=document.createElement('i');
        spark.className='mascotTrailSpark'+(index%2===0?' is-star':'')+(burst?' is-burst':'');
        const size=(burst?4.6:3.2)+Math.random()*(burst?5.6:4.4);
        const drift=(Math.random()-.5)*(burst?28:17);
        spark.style.left=`${Math.round(x+(Math.random()-.5)*(burst?20:11))}px`;
        spark.style.top=`${Math.round(y+(Math.random()-.5)*(burst?15:8))}px`;
        spark.style.setProperty('--spark-color',themeSparkColor());
        spark.style.setProperty('--spark-size',`${size.toFixed(2)}px`);
        spark.style.setProperty('--spark-life',`${Math.round((burst?760:610)+Math.random()*360)}ms`);
        spark.style.setProperty('--spark-x1',`${(drift*.25).toFixed(1)}px`);
        spark.style.setProperty('--spark-y1',`${(-4-Math.random()*7).toFixed(1)}px`);
        spark.style.setProperty('--spark-x2',`${(drift*.72).toFixed(1)}px`);
        spark.style.setProperty('--spark-y2',`${(5+Math.random()*9).toFixed(1)}px`);
        spark.style.setProperty('--spark-x3',`${drift.toFixed(1)}px`);
        spark.style.setProperty('--spark-y3',`${(14+Math.random()*14).toFixed(1)}px`);
        layer.appendChild(spark);
        spark.addEventListener('animationend',()=>spark.remove(),{once:true});
        setTimeout(()=>spark.remove(),1400);
      }

      function emitBurst(x,y,seed=0){
        for(let index=0;index<8;index++)emitSpark(x,y,seed+index,true);
      }

      function pathPoint(fromX,fromY,toX,toY,controlX,controlY,t){
        const one=1-t;
        return{
          x:one*one*fromX+2*one*t*controlX+t*t*toX,
          y:one*one*fromY+2*one*t*controlY+t*t*toY
        };
      }

      function startParticleTrail(path,duration,token){
        cancelAnimationFrame(particleFrame);
        const started=performance.now();
        let lastEmit=0,index=0;
        const tick=now=>{
          if(token!==particleToken)return;
          const raw=clamp((now-started)/duration,0,1);
          const t=smooth(raw);
          if(now-lastEmit>42&&raw>.045&&raw<.965){
            lastEmit=now;
            const p=path(t);
            emitSpark(p.x+36,p.y+60,index++);
            if(index%3===0)emitSpark(p.x+27,p.y+55,index++);
          }
          if(raw<1)particleFrame=requestAnimationFrame(tick);
        };
        particleFrame=requestAnimationFrame(tick);
      }

      function applyPose(pose){
        const mascot=stage();
        if(!mascot)return;
        clearTimeout(poseTimer);
        mascot.classList.remove(...poseClasses,'is-posing');
        mascot.classList.add(pose);
      }

      function finishPose(pose){
        const mascot=stage();
        if(!mascot)return;
        mascot.classList.add('is-posing');
        poseTimer=setTimeout(()=>mascot.classList.remove('is-posing'),920);
      }

      function hopTo(element,instant=false){
        const mascot=stage();
        if(!mascot||mascot.classList.contains('hidden')||!element)return;
        const pose=poseClasses[hopCount%poseClasses.length];
        const destination=coordinatesFor(element);
        hopCount++;
        applyPose(pose);

        if(currentX===null||currentY===null||instant||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
          settle(destination.x,destination.y);
          finishPose(pose);
          return;
        }

        const fromX=currentX,fromY=currentY;
        const dx=destination.x-fromX,dy=destination.y-fromY;
        const distance=Math.hypot(dx,dy);
        if(distance<12){settle(destination.x,destination.y);finishPose(pose);return}

        const duration=clamp(900+distance*.48,1040,1580);
        const direction=dx>=0?1:-1;
        const controlX=(fromX+destination.x)/2+direction*clamp(26+distance*.08,30,74);
        const controlY=Math.min(fromY,destination.y)-clamp(72+distance*.17,78,148);
        const path=t=>pathPoint(fromX,fromY,destination.x,destination.y,controlX,controlY,t);
        const spinDegrees=pose==='pose-spin'?360:pose==='pose-twirl'?190:pose==='pose-prance'?64:24;
        const frames=[];
        for(let index=0;index<=16;index++){
          const raw=index/16;
          const t=smooth(raw);
          const point=path(t);
          const lift=Math.sin(Math.PI*raw);
          const landingWiggle=Math.sin(Math.PI*raw*3)*(1-raw)*5;
          const rotation=direction*(spinDegrees*raw+landingWiggle);
          const yaw=pose==='pose-cheer'?Math.sin(Math.PI*raw)*18:Math.sin(Math.PI*raw*2)*8;
          const scale=1+.055*lift;
          frames.push({
            offset:raw,
            transform:`translate3d(${point.x}px,${point.y}px,${Math.round(34*lift)}px) rotateY(${yaw.toFixed(1)}deg) rotateZ(${rotation.toFixed(2)}deg) scale(${scale.toFixed(3)})`
          });
        }

        mascot.classList.add('is-traveling');
        mascot.style.setProperty('--hop-duration',`${duration}ms`);
        if(currentAnimation&&typeof currentAnimation.cancel==='function')currentAnimation.cancel();
        particleToken++;
        emitBurst(fromX+42,fromY+72,hopCount*10);
        startParticleTrail(path,duration,particleToken);

        if(typeof mascot.animate==='function'){
          const animation=mascot.animate(frames,{duration,easing:'linear',fill:'forwards'});
          currentAnimation=animation;
          animation.onfinish=()=>{
            if(currentAnimation!==animation)return;
            settle(destination.x,destination.y);
            mascot.classList.remove('is-traveling');
            emitBurst(destination.x+42,destination.y+72,hopCount*20);
            finishPose(pose);
            currentAnimation=null;
          };
          animation.oncancel=()=>{
            if(currentAnimation!==animation)return;
            mascot.classList.remove('is-traveling');
            currentAnimation=null;
          };
        }else{
          settle(destination.x,destination.y);
          mascot.classList.remove('is-traveling');
          finishPose(pose);
        }
      }

      function schedule(delay=2850){
        clearTimeout(hopTimer);
        if(active)hopTimer=setTimeout(next,delay);
      }

      function next(){
        if(!active||document.body.classList.contains('front-mode'))return;
        if(window.innerWidth<=768){PhoneMascot.start();return}
        if(document.hidden){schedule(4000);return}
        const targets=collectTargets();
        if(!targets.length){schedule(1000);return}
        if(targets[0]===perchElement()){
          /* Perched: a small pose in place, no travelling across the page. */
          const pose=poseClasses[hopCount%poseClasses.length];
          hopCount++;
          syncPerch();
          applyPose(pose);
          finishPose(pose);
        }else{
          targetIndex=(targetIndex+1)%targets.length;
          hopTo(targets[targetIndex],false);
        }
        /* V158 — calmer tour: one hop every ~9–12s, no wandering with reduced motion. */
        if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
        schedule(9000+Math.round(Math.random()*3000));
      }

      function start(){
        active=true;
        clearTimeout(hopTimer);
        if(window.innerWidth<=768){hopTimer=0;PhoneMascot.start();return}
        PhoneMascot.stop();
        requestAnimationFrame(()=>{
          const targets=collectTargets();
          if(targets.length){targetIndex=0;hopTo(targets[0],true)}
          syncPerch();
          schedule(1450);
        });
      }

      function stop(){
        active=false;
        PhoneMascot.stop();
        clearTimeout(hopTimer);
        clearTimeout(refreshTimer);
        clearTimeout(poseTimer);
        cancelAnimationFrame(particleFrame);
        particleToken++;
        if(currentAnimation&&typeof currentAnimation.cancel==='function')currentAnimation.cancel();
        currentAnimation=null;currentX=null;currentY=null;targetIndex=-1;hopCount=0;
        const mascot=stage();
        if(mascot)mascot.classList.remove('is-traveling','is-posing',...poseClasses);
        const layer=particleLayer();
        if(layer)layer.replaceChildren();
      }

      function refresh(){
        if(!active)return;
        if(window.innerWidth<=768){clearTimeout(hopTimer);hopTimer=0;PhoneMascot.start();return}
        PhoneMascot.stop();
        if(!hopTimer)schedule(1450);
        clearTimeout(refreshTimer);
        refreshTimer=setTimeout(()=>{
          const targets=collectTargets();
          if(!targets.length)return;
          targetIndex=Math.min(Math.max(targetIndex,0),targets.length-1);
          hopTo(targets[targetIndex],true);
        },150);
      }

      let perchFrame=0;
      const followPerch=()=>{
        if(!active||window.innerWidth<=768)return;
        cancelAnimationFrame(perchFrame);
        perchFrame=requestAnimationFrame(()=>{
          if(perchElement())syncPerch();else refresh();
        });
      };
      window.addEventListener('scroll',followPerch,{passive:true});
      window.addEventListener('resize',followPerch,{passive:true});
      return{start,stop,refresh,next};
    })();

    /* V173 — phones: the house mascot hops around the student record. It lands
       only where there is room (on the edge of a card, on a line, beside a
       title), never on words, photos or buttons, and follows the reader when
       the page is scrolled. */
    const PhoneMascot=(()=>{
      const TOP=60;
      let SIZE=56;
      const LEDGES=[['.asTiles>*','top'],['.ajResults','top'],['.ajResult+.ajResult','top'],['.ajNote,.ajLife,.ajDevoted','top'],['.ajActions button','top'],['.ajHead','bottom'],['.apCredit','top']];
      const SOLID='.asPhoto,.asTiles>*,.ajMark,.ajArrow,.ajActions button,.ajNote,.ajLife,.ajDevoted,.ajKoron,.ajSeals span,.soaRetainedNotice,.apEmpty,.ajEntry.is-wait>*';
      const WORDS='.asWho>*,.ajHead h2,.ajHead p>*,.ajLink,.ajKanji,.ajPoints span,.ajResult>:is(span,strong,b),.ajSeals strong,.ajSeals em:not(.apHidden),.apCredit span';
      const still=window.matchMedia('(prefers-reduced-motion: reduce)');
      let running=false,timer=0,settleTimer=0,spot=null,trail=[],left=0,moves=[],observer=null;

      const stage=()=>$('dormMascotStage'),page=()=>$('apStudent');
      const covered=()=>document.body.classList.contains('has-page')||['documentReviewModal','devotedFileModal','studentLoginModal','adminModal'].some(id=>$(id)&&!$(id).classList.contains('hidden'));
      const awake=()=>running&&PhoneApp.isPhone()&&!page().hidden&&!stage().classList.contains('hidden');
      const shut=element=>{const fold=element.closest('.ajFold');return Boolean(fold)&&!fold.closest('.ajEntry').classList.contains('is-open')};
      const near=rect=>rect.width>0&&rect.bottom>0&&rect.top<window.innerHeight+SIZE;
      const words=element=>{const range=document.createRange();range.selectNodeContents(element);return range.getBoundingClientRect()};

      function walls(easy){
        const list=[];
        page().querySelectorAll(SOLID).forEach(element=>{if(!shut(element)){const rect=element.getBoundingClientRect();if(near(rect))list.push(rect)}});
        page().querySelectorAll(WORDS).forEach(element=>{
          if(shut(element)||element.matches(easy?'.ajKanji':'.is-open .ajKanji'))return;
          const rect=words(element);
          if(near(rect))list.push(rect);
        });
        return list;
      }
      const clear=(x,y,list)=>!list.some(rect=>x+7<rect.right+3&&x+SIZE-7>rect.left-3&&y-SIZE+9<rect.bottom+1&&y-3>rect.top);
      const levelOf=(element,side)=>{const rect=element.getBoundingClientRect();return side==='bottom'?rect.bottom+7:rect.top};

      /* every place on the visible part of the page where it can stand */
      function places(easy){
        const list=walls(easy),found=[];
        SIZE=stage().offsetWidth||56;
        LEDGES.forEach(([selector,side])=>page().querySelectorAll(selector).forEach(element=>{
          if(shut(element))return;
          const rect=element.getBoundingClientRect(),y=levelOf(element,side);
          if(y-SIZE<TOP||y>window.innerHeight-8||rect.width<SIZE)return;
          const free=[];
          for(let x=Math.max(4,rect.left-4);x<=Math.min(window.innerWidth-SIZE-4,rect.right-SIZE+4);x+=9)if(clear(x,y,list))free.push(x);
          if(free.length)found.push({element,side,y,easy,x:free[Math.floor(Math.random()*free.length)]});
        }));
        /* a narrow screen can be full: then the row of marks may be covered for a moment */
        return found.length>1||easy?found:places(true);
      }
      function standing(){
        if(!spot||!spot.element.isConnected||shut(spot.element))return false;
        const box=$('asMascot').getBoundingClientRect(),y=levelOf(spot.element,spot.side);
        return Math.abs(y-(spot.top+box.top))<3&&y-SIZE>=TOP-6&&y<=window.innerHeight&&clear(spot.left+box.left,y,walls(spot.easy));
      }

      const at=(x,y)=>'translate3d('+x.toFixed(1)+'px,'+y.toFixed(1)+'px,0)';
      function rest(){moves.forEach(move=>move.cancel());moves=[]}

      function leap(target,from){
        const mascot=stage(),figure=$('dormMascotBody'),box=$('asMascot').getBoundingClientRect();
        const x1=target.x-box.left,y1=target.y-box.top-SIZE,x0=from?from.x-box.left:spot.left,y0=from?from.y-box.top-SIZE:spot.top-SIZE;
        const distance=Math.hypot(x1-x0,y1-y0),turn=x1>=x0?1:-1;
        rest();
        spot={element:target.element,side:target.side,easy:target.easy,left:x1,top:y1+SIZE};
        trail=[target.element].concat(trail).slice(0,3);
        mascot.style.transform=at(x1,y1);
        mascot.classList.add('is-out');
        if(still.matches||!mascot.animate)return 0;
        const crouch=120,flight=Math.min(860,Math.max(430,330+distance*1.15)),land=200,total=crouch+flight+land;
        const lift=26+Math.abs(y1-y0)*.34+distance*.1;
        const path=[{offset:0,transform:at(x0,y0)}];
        for(let step=0;step<=14;step++){
          const t=step/14;
          path.push({offset:(crouch+flight*t)/total,transform:at(x0+(x1-x0)*t,y0+(y1-y0)*t-4*lift*t*(1-t))});
        }
        path.push({offset:1,transform:at(x1,y1)});
        const part=ms=>Math.min(1,ms/total);
        moves=[mascot.animate(path,{duration:total}),figure.animate([
          {offset:0,transform:'scale(1,1)'},
          {offset:part(crouch*.8),transform:'scale(1.13,.83)'},
          {offset:part(crouch+flight*.16),transform:'scale(.93,1.09) rotate('+turn*-7+'deg)'},
          {offset:part(crouch+flight*.55),transform:'scale(1,1) rotate('+turn*4+'deg)'},
          {offset:part(crouch+flight*.92),transform:'scale(.95,1.07) rotate('+turn*6+'deg)'},
          {offset:part(crouch+flight+50),transform:'scale(1.15,.8) rotate(0deg)'},
          {offset:part(crouch+flight+130),transform:'scale(.97,1.04)'},
          {offset:1,transform:'scale(1,1)'}
        ],{duration:total,easing:'linear'})];
        return total;
      }

      /* a small hop on the spot, for places with nowhere else to go */
      function bounce(){
        const figure=$('dormMascotBody');
        if(still.matches||!figure.animate)return 0;
        rest();
        moves=[figure.animate([
          {transform:'translateY(0) scale(1.12,.85)'},{offset:.42,transform:'translateY(-17px) scale(.96,1.06)'},{offset:.82,transform:'translateY(0) scale(1.1,.87)'},{transform:'translateY(0) scale(1,1)'}
        ],{duration:560,easing:'cubic-bezier(.35,.1,.45,1)'})];
        return 560;
      }

      function plan(delay){clearTimeout(timer);if(running)timer=setTimeout(next,delay)}
      function next(){
        if(!awake())return plan(1500);
        if(document.hidden||covered())return plan(900);
        const box=$('asMascot').getBoundingClientRect(),seen=spot&&spot.top+box.top>TOP&&spot.top+box.top-SIZE<window.innerHeight;
        const list=places();
        if(!list.length){
          /* nothing but words on this part of the page: wait out of sight */
          if(!standing()){stage().classList.remove('is-out');spot=null}
          return plan(1200);
        }
        if(!seen){
          /* scrolled away: jump back in from the edge it went out of */
          const above=spot&&spot.top+box.top<=TOP,target=list.sort((a,b)=>above?a.y-b.y:b.y-a.y)[0];
          left=2;
          const wait=leap(target,{x:Math.min(window.innerWidth-SIZE,Math.max(0,target.x+(target.x>window.innerWidth/2?-54:54))),y:above||!spot?TOP-10:window.innerHeight+SIZE});
          return plan(wait+500);
        }
        if(still.matches){if(!standing())leap(list[0]);return plan(2500)}
        const here={x:spot.left+box.left,y:spot.top+box.top};
        const far=item=>Math.hypot(item.x-here.x,item.y-here.y);
        const fresh=list.filter(item=>!trail.includes(item.element)&&far(item)>46);
        const reach=fresh.filter(item=>far(item)<330);
        const options=reach.length?reach:fresh.length?fresh.sort((a,b)=>far(a)-far(b)).slice(0,2):list.filter(item=>far(item)>46);
        const target=options[Math.floor(Math.random()*options.length)];
        const wait=target?leap(target):bounce();
        left--;
        if(left>0)plan(wait+140+Math.random()*220);
        else{left=2+Math.floor(Math.random()*3);plan(wait+950+Math.random()*1100)}
      }

      /* the page moved under it: look again once things are quiet */
      function moved(){
        if(!running)return;
        clearTimeout(settleTimer);
        settleTimer=setTimeout(()=>{if(awake()&&!covered()&&!standing())next()},170);
      }

      function start(){
        const mascot=stage(),layer=$('asMascot');
        if(!mascot||!layer)return;
        if(mascot.parentElement!==layer)layer.appendChild(mascot);
        mascot.classList.remove('is-parked','is-entering');
        if(running)return;
        running=true;left=3;spot=null;trail=[];
        window.addEventListener('scroll',moved,{passive:true});
        window.addEventListener('resize',moved,{passive:true});
        if(window.ResizeObserver){observer=new ResizeObserver(moved);observer.observe($('asJourney'));observer.observe($('asTiles'))}
        plan(420);
      }
      function stop(){
        if(!running)return;
        running=false;
        clearTimeout(timer);clearTimeout(settleTimer);
        rest();
        window.removeEventListener('scroll',moved);
        window.removeEventListener('resize',moved);
        if(observer)observer.disconnect();
        observer=null;spot=null;
        stage().classList.remove('is-out');
      }
      return{start,stop};
    })();

    function renderDormMascot(dorm){
      const stage=$('dormMascotStage'),body=$('dormMascotBody');
      if(!stage||!body)return;
      const theme=String(dorm&&dorm.theme||'').toLowerCase();
      if(!['yamiyo','tsukiyomi','kosei'].includes(theme)){hideDormMascot();return}
      stage.classList.remove('hidden','mascot-yamiyo','mascot-tsukiyomi','mascot-kosei');
      stage.classList.add('mascot-'+theme);
      stage.dataset.mascotTheme=theme;
      body.innerHTML=dormMascotSvg(theme);
      stage.classList.remove('is-entering');
      void stage.offsetWidth;
      stage.classList.add('is-entering');
      if(window.DormMascotTour)window.DormMascotTour.start();
    }

    function hideDormMascot(){
      const stage=$('dormMascotStage');
      if(window.DormMascotTour)window.DormMascotTour.stop();
      if(stage){stage.classList.add('hidden');stage.classList.remove('is-entering','is-traveling','is-posing','pose-twirl','pose-cheer','pose-spin','pose-prance')}
    }

    function renderDorm(dorm){const box=$('dormCrest');box.innerHTML='';const urls=uniqueImageUrls([...(Array.isArray(dorm.logoUrls)?dorm.logoUrls:[]),dorm.logoUrl]);if(urls.length){const img=new Image();img.alt=(dorm.name||'Dormitory')+' crest';img.referrerPolicy='no-referrer';box.appendChild(img);loadImageFallback(img,urls,()=>{const emblem=document.createElement('div');emblem.className='crestEmblemFallback';emblem.textContent=dorm.code||String(dorm.name||'?').slice(0,3);img.replaceWith(emblem)})}const label=document.createElement('div');label.className='crestName';label.textContent=dorm.name||'UNASSIGNED';box.appendChild(label)}

    /* V197 — "1ST RANK" -> {label:'1st Rank',tone:'is-first'}; null without a rank */
    function rankOf(value){
      const raw=String(value||'').replace(/\s+/g,' ').trim();
      if(!/[\p{L}\d]/u.test(raw)||/^unranked$/i.test(raw))return null;
      const place=raw.match(/^(\d{1,3})\s*(?:st|nd|rd|th)?\s*(?:rank)?$/i),number=place?Number(place[1]):0;
      const ending=number%100>10&&number%100<14?'th':['th','st','nd','rd'][number%10]||'th';
      return{label:place?number+ending+' Rank':phoneCase(raw,true),tone:number===1?'is-first':number===2?'is-second':''};
    }
    const rankTone=value=>(rankOf(value)||{tone:''}).tone;
    /* look: '' in the header, 'is-small' in Profile Detail */
    function rankBadge(value,look){
      const rank=rankOf(value);
      return rank?'<span class="rkBadge'+(rank.tone?' '+rank.tone:'')+(look?' '+look:'')+'">'+escapeHtml(rank.label)+'</span>':'';
    }

    function normalizedMobileRank(rank,isGraduated){
      const raw=String(rank||'').trim();
      if(!raw||raw==='-')return{label:isGraduated?'ALUMNI':'UNRANKED',theme:''};
      let label=raw.replace(/\s+/g,' ').toUpperCase();
      if(!/RANK/.test(label))label=label+' RANK';
      const theme=/\b1(?:ST)?\b|1ST RANK/.test(label)?'first':/\b2(?:ND)?\b|2ND RANK/.test(label)?'second':'';
      return{label,theme};
    }

    /* V172 — phone student record: house header, three tiles, then the school
       years as one line of semesters. Every semester opens and closes on its
       own; the newest one starts open. */
    const phoneRecord={owner:'',data:null,points:null,academic:null,message:'',open:new Map()};

    function phonePicture(box,urls,alt,emptyHtml){
      const list=uniqueImageUrls(urls),key=list.join('|');
      /* a silent refresh keeps the picture that is already there */
      if(key&&box.phoneKey===key&&box.classList.contains('has-image'))return;
      box.phoneKey=key;
      box.innerHTML=emptyHtml;
      box.classList.remove('has-image');
      if(!list.length)return;
      const image=new Image();
      image.alt=alt;image.referrerPolicy='no-referrer';image.decoding='async';
      image.addEventListener('load',()=>{if(image.parentNode===box)box.classList.add('has-image')});
      box.appendChild(image);
      loadImageFallback(image,list,()=>{box.phoneKey='';box.innerHTML=emptyHtml});
    }

    /* "ACTIVE" -> "Active", "1ST RANK" -> "1st rank", "4 NENSEI" -> "4 Nensei" */
    function phoneCase(value,everyWord){
      const lower=String(value==null?'':value).trim().toLocaleLowerCase('en-US');
      return everyWord?lower.replace(/(^|[\s(/-])(\p{L})/gu,(match,gap,letter)=>gap+letter.toLocaleUpperCase('en-US')):lower.replace(/^\p{L}/u,letter=>letter.toLocaleUpperCase('en-US'));
    }

    /* the sheet writes entries in capitals; on a phone they read better as a
       title. Codes such as FHP or W2 and mixed-case text stay untouched. */
    const PHONE_SMALL_WORDS=/^(of|the|and|in|to|for|on|at|dan|di|ke|yang|dari|untuk)$/;
    const PHONE_CODES_KEPT=/^(SOA|OWL|OWLS|NEWT|NEWTS|UTS|UAS|JMC|FHP|JKT)$/;
    const PHONE_ROMAN=/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;
    function phoneTitle(value){
      const raw=String(value==null?'':value).trim();
      if(!raw||raw!==raw.toLocaleUpperCase('en-US'))return raw;
      let first=true;
      return raw.replace(/\p{L}[\p{L}\p{M}'’]*/gu,word=>{
        const lower=word.toLocaleLowerCase('en-US'),start=first;
        first=false;
        if(PHONE_SMALL_WORDS.test(lower))return start?lower.charAt(0).toLocaleUpperCase('en-US')+lower.slice(1):lower;
        if(word.length<3||PHONE_ROMAN.test(word)||PHONE_CODES_KEPT.test(word)||!/[AEIOUYĀĪŪĒŌ]/.test(word))return word;
        return lower.charAt(0).toLocaleUpperCase('en-US')+lower.slice(1);
      });
    }

    /* "902GP" -> big number + small unit */
    function phoneFigure(value,unit){
      const match=String(value==null?'':value).trim().match(/^([+\-−]?[\d.,]+)\s*([A-Z]*)$/i);
      return match?escapeHtml(match[1])+'<small>'+escapeHtml(match[2]||unit)+'</small>':escapeHtml(value);
    }

    /* "PERIODE XXVI A.R. [22 NOVEMBER - 20 DESEMBER 2026]" -> name + dates */
    function phonePeriodHtml(value){
      const raw=String(value||'CURRENT SEMESTER').trim();
      const match=raw.match(/^(.+?)\s*[\[(]\s*(.+?)\s*[\])]\s*$/);
      return match
        ?'<b>'+escapeHtml(phoneTitle(match[1]))+'</b> <span>'+escapeHtml(phoneCase(match[2].replace(/\s+-\s+/g,' – '),true))+'</span>'
        :'<b>'+escapeHtml(phoneTitle(raw))+'</b>';
    }

    /* On screen a school year reads 1年生, 2年生 ... The sheets keep "4 NENSEI",
       and so do the documents: their PDF text has no Japanese letters. */
    function gakuseiYear(value){
      return String(value==null?'':value).replace(/([1-9])\s*(?:st|nd|rd|th)?\s*NEN\s*SEI(?![A-Z])/gi,'$1年生');
    }
    const isYear=value=>/^[1-9]年生$/.test(value);
    const yearHtml=value=>isYear(value)?'<span class="jpYear" lang="ja">'+value+'</span>':escapeHtml(value);

    /* the dates in that title: "22 Nov – 20 Dec 2026" */
    const PHONE_MONTHS={JAN:'Jan',FEB:'Feb',MAR:'Mar',APR:'Apr',MEI:'May',MAY:'May',JUN:'Jun',JUL:'Jul',AGU:'Aug',AUG:'Aug',SEP:'Sep',OKT:'Oct',OCT:'Oct',NOV:'Nov',DES:'Dec',DEC:'Dec'};
    function phonePeriodDates(value){
      const match=String(value||'').match(/[\[(]\s*(.+?)\s*[\])]\s*$/);
      return match?match[1].replace(/\s+-\s+/g,' – ').replace(/\p{L}{3,}/gu,word=>PHONE_MONTHS[word.slice(0,3).toUpperCase()]||phoneCase(word)):'';
    }

    /* "PERIODE XXVI A.R. [...]" and "26 A.R." are the same semester: 26 */
    function phoneSemesterNumber(value){
      const raw=String(value==null?'':value).toUpperCase();
      const digits=raw.match(/(\d{1,3})\s*A\s*\.?\s*R\b/)||raw.match(/^\s*(\d{1,3})\b/);
      if(digits)return Number(digits[1]);
      const roman=raw.match(/\b([IVXLCDM]{1,9})\s+A\s*\.?\s*R\b/);
      if(!roman)return -1;
      const worth={I:1,V:5,X:10,L:50,C:100,D:500,M:1000};
      return roman[1].split('').reduce((sum,letter,index,all)=>sum+(worth[letter]<(worth[all[index+1]]||0)?-worth[letter]:worth[letter]),0);
    }

    const phoneGrade=value=>{const year=gakuseiYear(value);return /[a-z]/i.test(year)?phoneCase(year,true):year};

    const PHONE_HOUSES={kosei:'Kōsei',tsukiyomi:'Tsukiyomi',yamiyo:'Yamiyo'};
    const phoneTint=()=>phoneHouse()?'dorm-'+phoneHouse():'';
    const phoneHouse=()=>Object.keys(PHONE_HOUSES).find(key=>$('apStudent').classList.contains('dorm-'+key))||'';

    function renderPhoneHead(info,loading){
      const known=PhoneApp.known,page=$('apStudent');
      Object.keys(PHONE_HOUSES).forEach(key=>page.classList.toggle('dorm-'+key,key===info.theme));
      page.classList.toggle('is-loading',Boolean(loading));
      text('asName',info.namaLatin||(loading?info.nomorId:'-'));
      text('asCode',info.namaLatin||'');
      $('asName').classList.toggle('is-long',String(info.namaLatin||'').length>22);
      const kanji=known(info.namaKanji);
      text('asKanji',kanji);
      $('asKanji').hidden=!kanji;
      $('asRank').innerHTML=rankBadge(info.rank);
      phonePicture($('asPhoto'),PhoneApp.sized(info.photo||[],480),'Student photo','<b aria-hidden="true">'+escapeHtml((known(info.namaLatin)||' ').charAt(0))+'</b>');
      phonePicture($('asLogo'),info.logo||[],'','');
      /* the colours and the crest already tell the house, so the line starts with the ID */
      const grade=loading?'':known(info.grade);
      $('asFacts').innerHTML=[known(info.nomorId)&&(info.namaLatin||!loading)?'<b>'+escapeHtml(info.nomorId)+'</b>':'',
        grade&&grade.toLowerCase()!==String(info.status||'').toLowerCase()?'<span'+(/[\p{Script=Han}]/u.test(grade)?' lang="ja"':'')+'>'+escapeHtml(grade)+'</span>':'',
        info.status?'<strong class="'+info.statusTone+'">'+escapeHtml(info.status)+'</strong>':''].filter(Boolean).join(' · ');
      $('asTranscript').disabled=Boolean(loading);
      const account=$('asX'),link=/^https?:/i.test(info.x||'')?info.x:'';
      account.hidden=!link;
      if(link){account.href=link;account.setAttribute('aria-label','Open the X account of '+(info.namaLatin||info.nomorId))}
      else account.removeAttribute('href');
    }

    /* the moment a record is opened: name and photo are known, the rest loads */
    function phoneRecordWaiting(){
      Object.assign(phoneRecord,{owner:'',data:null,points:null,academic:null,message:''});
      $('asTiles').className='asTiles';
      $('asTiles').innerHTML='<div class="is-wait"></div>'.repeat(3);
      $('asTiles').apHtml=null;
      drawPhoneJourney();
    }

    function renderPhoneProfile(data,dorm,status){
      const d=data||{},house=dorm||{},state=status||{},graduated=Boolean(d.isGraduated);
      if(phoneRecord.owner!==String(d.nomorId||''))Object.assign(phoneRecord,{owner:String(d.nomorId||''),academic:null,message:'',open:new Map()});
      phoneRecord.data=d;
      phoneRecord.status=phoneCase(state.label||'Active');
      renderPhoneHead({
        namaLatin:d.namaLatin,namaKanji:d.namaKanji,nomorId:d.nomorId,photo:mediaImageUrls(d.foto),rank:state.theme==='graduated'?'':d.rank,x:d.usernameXLink,
        theme:gpDormClass(house.theme||house.code||house.name||'').slice(5),house:phoneCase(house.name||'',true),
        logo:[...(Array.isArray(house.logoUrls)?house.logoUrls:[]),house.logoUrl],
        grade:phoneGrade(d.tingkatKelas),
        status:phoneRecord.status,statusTone:state.theme==='leave'?'is-warn':state.theme==='graduated'?'is-gold':'is-good'
      },false);
      drawPhoneTiles(d,graduated);
      PhoneApp.studentReady(d,house);
    }

    /* ---------- balance, ID card, profile ---------- */
    function drawPhoneTiles(d,graduated){
      const known=PhoneApp.known,balance=known(d.financeBalance),money=balance.match(/^([^\d\-−]+?)\s*([\d\-−].*)$/);
      const tile=(page,value,label,long)=>'<'+(page?'button type="button" data-page="'+page+'"':'div')+(long?' class="is-long"':'')+'><strong>'+value+'</strong><em>'+label+'</em></'+(page?'button':'div')+'>';
      const tiles=[
        balance||!graduated?tile('',money?'<i lang="ja">'+escapeHtml(money[1])+'</i> '+escapeHtml(money[2]):escapeHtml(balance||'—'),'Balance',balance.length>9):'',
        graduated?tile('card','Certificate','Completion'):tile('card','ID Card','Nametag'),
        tile('profile','Profile','Detail')
      ].filter(Boolean);
      const box=$('asTiles');
      box.className='asTiles is-'+tiles.length;
      PhoneApp.put(box,tiles.join(''));
      box.onclick=event=>{
        const button=event.target.closest('[data-page]');
        if(!button)return;
        if(button.dataset.page==='card')openPhoneIdCard((phoneRecord.data||{}).idCard||{},Boolean((phoneRecord.data||{}).isGraduated));
        else openPhoneDetails();
      };
    }

    /* ---------- pages behind the tiles ---------- */
    function openPhoneDetails(){
      const d=phoneRecord.data||{},known=PhoneApp.known,graduated=Boolean(d.isGraduated);
      const row=(label,value,html)=>'<div><dt>'+label+'</dt><dd>'+(html||escapeHtml(known(value)||'—'))+'</dd></div>';
      const username=d.usernameXLink&&known(d.usernameX)?'<a href="'+escapeHtml(d.usernameXLink)+'" target="_blank" rel="noopener">'+escapeHtml(d.usernameX)+'</a>':'';
      const house=(d.asrama||{}).name;
      const jobs=Array.isArray(d.daftarPekerjaan)?d.daftarPekerjaan:[];
      PhoneApp.page({title:'Profile Detail',className:phoneTint(),html:
        '<dl class="apCard apFacts">'+
          row('Name',d.namaLatin)+(known(d.namaKanji)?row('Kanji','','<span lang="ja">'+escapeHtml(d.namaKanji)+'</span>'):'')+
          row('Gakusei ID',d.nomorId)+row('House',house?phoneCase(house,true):'')+
          row('Current grade',phoneGrade(d.tingkatKelas))+
          row('Status',phoneRecord.status)+(graduated?'':row('Current rank','Unranked',rankBadge(d.rank,'is-small')))+
          row('Date of birth',d.tanggalLahir)+row('X username',d.usernameX,username)+
          (graduated?row('Enrollment date',d.enrollmentDate)+row('Graduation date',d.graduationDate):'')+
        '</dl>'+
        (graduated?'':'<h2 class="apHead">Side Occupations</h2>'+(jobs.length
          ?'<ul class="apCard apFacts is-stack">'+jobs.map(item=>'<li><strong>'+escapeHtml(phoneTitle(item.workplace||'-'))+'</strong><em>'+escapeHtml(item.position||'-')+'</em></li>').join('')+'</ul>'
          :'<p class="apEmpty">No side occupation is recorded.</p>'))});
    }

    function openPhoneIdCard(media,graduated){
      const title=graduated?'Study Completion Certificate':'ID Card / Nametag';
      PhoneApp.page({title:graduated?'Certificate':'ID Card / Nametag',sub:graduated?title:'',className:phoneTint(),html:'<div class="asDocument"></div>'+
        (media.url?'<a class="apButton" href="'+escapeHtml(media.url)+'" target="_blank" rel="noopener">'+(graduated?'Open certificate':'Open ID card / nametag')+'</a>':''),
        mount:body=>phonePicture(body.querySelector('.asDocument'),mediaImageUrls(media),title,'<p class="apEmpty">'+(graduated?'Certificate':'ID card')+' preview is unavailable.</p>')});
    }

    function phoneLifePath(data){
      const id=String(data.postGraduationId||'').trim();
      const active=Boolean(id&&data.postGraduationResidentActive);
      const title=!id?'Beyond JMC':active?'Post-Graduation Residency':'Residency Concluded';
      const story=!id
        ?'Upon graduation, destiny may lead this Gakusei either back to the ordinary world or onward to life as an adult wizard under the auspices of JMC.'
        :active
          ?'Upon graduation, destiny guided this Gakusei to JMC, where they were welcomed as a resident under ID '+id+'.'
          :'After graduation, this Gakusei embraced life within JMC for a time, under Resident ID '+id+', before ultimately choosing a new path, voluntarily withdrawing their residency and returning to the ordinary world.';
      return '<strong>'+title+'</strong><p>'+escapeHtml(story)+'</p>';
    }

    function renderGraduatedMilestoneDates(data){
      const d=data||{};
      const graduated=Boolean(d.isGraduated);
      const enrollment=graduated?(String(d.enrollmentDate||'').trim()||'—'):'—';
      const graduation=graduated?(String(d.graduationDate||'').trim()||'—'):'—';

      const desktopPanel=$('graduatedDatesPanel');
      if(desktopPanel){
        desktopPanel.classList.toggle('hidden',!graduated);
        text('desktopEnrollmentDate',enrollment);
        text('desktopGraduationDate',graduation);
      }
    }

    /* ---------- the school years, newest semester first ---------- */
    const PHONE_CODES=['gp','rp','fhp'];
    const phoneYear=value=>{const match=String(value||'').match(/[1-9]/);return match?Number(match[0]):0};
    const phoneTotal=code=>phoneFigure(pointTotal(((phoneRecord.points||{}).totals||{})[code],code.toUpperCase()),code.toUpperCase());

    function renderMobilePoints(pointData){
      phoneRecord.points=pointData||null;
      drawPhoneJourney();
    }
    function renderMobileAcademicLoading(){
      phoneRecord.academic=null;
      phoneRecord.message='';
      drawPhoneJourney();
    }
    function renderMobileAcademicError(message){
      phoneRecord.academic=[];
      phoneRecord.message=message||'Academic Records could not be loaded.';
      drawPhoneJourney();
    }
    function renderMobileAcademic(data){
      phoneRecord.academic=(Array.isArray(data&&data.records)?data.records:[]).filter(record=>record&&record.sourceAvailable!==false);
      phoneRecord.message=phoneRecord.academic.length?'':data&&data.message||'No recorded academic semester was found for this student.';
      drawPhoneJourney();
    }

    /* one entry per semester; the current points join the semester they belong to */
    function phoneSemesters(){
      const d=phoneRecord.data||{},points=phoneRecord.points,known=PhoneApp.known,list=[];
      const pointNumber=points?phoneSemesterNumber(points.semesterTitle):-1;
      let waiting=Boolean(points);
      const pointsOnly=()=>({key:pointNumber<0?'now':'s'+pointNumber,title:pointNumber<0?'Current Semester':pointNumber+' A.R.',year:phoneYear(d.tingkatKelas),
        sub:pointNumber<0?'':'Current semester',points});
      (phoneRecord.academic||[]).forEach((record,index)=>{
        if(record.recordType==='GRADUATED_DEVOTED'){
          list.push({key:'devoted',title:'Devoted Student',kanji:'専',sub:known(record.devotedStudentSubject),record,devoted:true});
          return;
        }
        const number=phoneSemesterNumber(record.semesterTitle)>=0?phoneSemesterNumber(record.semesterTitle):phoneSemesterNumber(record.sheetName);
        if(waiting&&number!==pointNumber&&(pointNumber<0||number<pointNumber)){list.push(pointsOnly());waiting=false}
        const own=waiting&&number===pointNumber;
        if(own)waiting=false;
        list.push({key:number<0?'r'+index:'s'+number,title:number<0?String(record.semesterTitle||'-'):number+' A.R.',year:phoneYear(record.nenseiLabel),record,points:own?points:null,
          sub:known(record.rankingResult)?phoneCase(record.rankingResult):'',
          state:phoneCase(known(record.gradeStatus)||'No status'),tone:gradeClass(record.gradeStatus)});
      });
      if(waiting)list.push(pointsOnly());
      if(list.length)list[0].first=true;
      /* signed in on your own record: the semester with SOA choices is open too */
      const soa=StudentPortalAuth.matchesStudent(currentStudentId)&&list.find(item=>item.record&&!item.devoted&&(isSOAPromotedRecord(item.record)||isSOARetainedRecord(item.record)));
      if(soa)soa.first=true;
      if(d.isGraduated)list.unshift({key:'life',title:'After Graduation',kanji:'卒',sub:known(d.graduationDate),first:true,life:true});
      return list;
    }

    function drawPhoneJourney(){
      const box=$('asJourney');
      if(!box)return;
      const list=document.createElement('ol');
      phoneSemesters().forEach((item,index)=>list.appendChild(phoneSemesterEntry(item,index)));
      if(!phoneRecord.academic)list.insertAdjacentHTML('beforeend','<li class="ajEntry is-wait" aria-hidden="true"><i></i><span><b></b><b></b></span></li>'.repeat(4));
      box.textContent='';
      box.appendChild(list);
      if(phoneRecord.academic&&phoneRecord.message)box.appendChild(acfElement('apEmpty',escapeHtml(phoneRecord.message)));
      box.setAttribute('aria-busy',String(!phoneRecord.academic));
      PhoneSoa.refresh();
      box.onclick=event=>{
        const button=event.target.closest('button'),go=button&&button.dataset.go;
        if(go==='points')openPhonePoints();
        else if(go==='honours')openPhoneHonours(button.dataset.key);
        else if(event.target.closest('.ajHead')){
          const entry=event.target.closest('.ajEntry'),open=!entry.classList.contains('is-open');
          phoneRecord.open.set(entry.dataset.key,open);
          phoneEntryState(entry,open);
        }
      };
    }
    function phoneEntryState(entry,open){
      const arrow=entry.querySelector('.ajArrow');
      entry.classList.toggle('is-open',open);
      entry.querySelector('.ajFold').inert=!open;
      arrow.setAttribute('aria-expanded',String(open));
      arrow.setAttribute('aria-label',(open?'Close ':'Open ')+arrow.dataset.name);
    }

    function phoneSemesterEntry(item,index){
      const entry=document.createElement('li'),name=escapeHtml(item.title);
      const place=item.record?item.devoted?'':rankTone(item.sub):item.points?rankTone((phoneRecord.data||{}).rank):'';
      entry.className='ajEntry'+(item.tone?' is-'+item.tone:'')+(place?' has-rank '+place.replace('is-','rank-'):'')+(item.points?' has-points':'')+(item.points&&item.title.length>9?' is-stacked':'');
      entry.dataset.key=item.key;
      const marks=item.record&&!item.devoted?(item.record.subjects||[]).map(subject=>acfParseMark(subject.kanjiMark)).filter(mark=>mark.kanji):[];
      const size=marks.reduce((sum,mark)=>sum+mark.kanji.length,0);
      entry.innerHTML=
        '<span class="ajMark'+(item.kanji||!item.year?'':' is-year')+'" lang="ja"'+(item.kanji?' aria-hidden="true"':'')+'>'+(item.kanji||(item.year?item.year+'<i>年生</i>':'年'))+'</span>'+
        '<div class="ajMain"><div class="ajHead"><h2>'+name+'</h2>'+
          (item.points?'<button type="button" class="ajLink" data-go="points">See '+(item.key==='now'?'':name+' ')+'Point Log</button>'
            :'<span class="ajKanji'+(size>5?' is-many':'')+'" lang="ja" aria-hidden="true">'+(size<=10?marks.map(mark=>'<i'+(mark.tone==='e'?' class="is-fail"':'')+'>'+escapeHtml(mark.kanji)+'</i>').join(''):'')+'</span>')+
          '<button type="button" class="ajArrow" aria-controls="ajBody'+index+'" data-name="'+name+'"></button>'+
          (item.sub||item.state?'<p><span'+(item.record&&!item.devoted&&rankTone(item.sub)?' class="'+rankTone(item.sub)+'"':'')+'>'+escapeHtml(item.sub||'')+'</span>'+(item.state?'<b>'+escapeHtml(item.state)+'</b>':'')+'</p>':'')+
        '</div><div class="ajFold"><div id="ajBody'+index+'" class="ajBody"></div></div></div>';
      const body=entry.querySelector('.ajBody');
      if(item.points)body.appendChild(acfElement('ajPoints',PHONE_CODES.map(code=>'<span class="'+code+'">'+phoneTotal(code)+'</span>').join('')));
      if(item.life)body.appendChild(acfElement('ajLife',phoneLifePath(phoneRecord.data||{})));
      else if(item.devoted)phoneDevotedBody(body,item.record);
      else if(item.record)phoneRecordBody(body,item);
      else if(phoneRecord.academic&&phoneRecord.academic.length)body.appendChild(acfElement('ajNote','No published results for this semester yet.'));
      phoneEntryState(entry,phoneRecord.open.has(item.key)?phoneRecord.open.get(item.key):Boolean(item.first));
      return entry;
    }

    /* V187 — SOA on your own record. The results stay a plain list: one button
       beside the detail opens a sheet with every subject that has something to
       do with SOA (can be applied for, sent, passed, or closed by the admin). */
    const PhoneSoa=(()=>{
      const working=new Map(),asked=new Set();
      let sheet=null;
      const rowKey=(record,name)=>soaSemesterForRecord(record)+'|'+name;
      const recordOf=key=>{const item=phoneSemesters().find(entry=>entry.key===key);return item&&item.record||null};

      /* the same rules as the desktop button (createSOAActionCell, syncSOAActionButton) */
      function rowsOf(record){
        if(!record||!StudentPortalAuth.matchesStudent(currentStudentId)||!isSOAPromotedRecord(record))return[];
        return (record.subjects||[]).map(subject=>{
          const name=String(subject&&subject.name||'').trim(),semester=soaSemesterForRecord(record);
          const application=StudentPortalAuth.findApplication(semester,name);
          const state=application&&isSOAPassedApplicationWithSubject(application,subject)?'passed'
            :!application&&!isSOAEligibleKanjiMark(subject&&subject.kanjiMark)?''
            :application||StudentPortalAuth.isSubmitted(semester,name)?'sent'
            :SOAAccessControl.isOpen()?'apply':'closed';
          return{subject,name,state,application,key:rowKey(record,name),mark:acfParseMark(subject&&subject.kanjiMark)};
        }).filter(row=>row.state);
      }

      /* ---------- the button on the semester ---------- */
      function dress(button,rows){
        const open=rows.filter(row=>row.state==='apply').length,closed=!open&&rows.every(row=>row.state==='closed');
        button.className='ajSoa'+(open?' is-open':'');
        const html=open?'Apply SOA<i aria-hidden="true">'+open+'</i>':closed?'SOA Closed':'SOA Status';
        if(button.innerHTML!==html)button.innerHTML=html;
        button.setAttribute('aria-label',open?'Apply SOA, '+open+' eligible subject'+(open===1?'':'s'):closed?'SOA is closed, see subjects':'See SOA status');
      }
      function button(item){
        const rows=rowsOf(item.record);
        if(!rows.length)return null;
        const element=document.createElement('button');
        element.type='button';
        element.dataset.soa=item.key;
        dress(element,rows);
        element.addEventListener('click',()=>open(item.key));
        return element;
      }

      /* ---------- the sheet ---------- */
      function rowHtml(row,index){
        const name=escapeHtml(phoneTitle(row.name||'-')),busy=working.get(row.key),ask=row.state==='sent'&&asked.has(row.key)&&!busy;
        const number=String(row.subject.numberMark==null?'':row.subject.numberMark).trim(),letter=row.mark.letter||row.mark.kanji||row.mark.raw||'-';
        const mark='Mark '+escapeHtml(letter)+(number&&number!=='-'?', '+escapeHtml(number):'');
        const word=ask?'Cancel this request?':row.state==='apply'?mark:row.state==='sent'?'Request sent':row.state==='passed'?'Passed, upgraded to '+escapeHtml(letter):mark;
        const act=(kind,label,words)=>'<button type="button" class="soa'+kind+'" data-soa-act="'+kind.toLowerCase()+'" data-row="'+index+'" aria-label="'+words+' '+name+'">'+label+'</button>';
        return '<li class="is-'+row.state+(ask?' is-ask':'')+'"><span lang="ja" aria-hidden="true">'+escapeHtml(row.mark.kanji||letter)+'</span><div><strong>'+name+'</strong><em>'+word+'</em></div>'+
          (busy?'<b class="soaBusy">'+escapeHtml(busy)+'</b>'
            :ask?'<p>'+act('Keep','Keep','Keep the SOA request for')+act('Drop','Yes, Cancel','Yes, cancel the SOA request for')+'</p>'
            :row.state==='apply'?act('Apply','Apply','Apply SOA for')
            :row.state==='sent'?act('Cancel','Cancel','Cancel the SOA request for')
            :row.state==='passed'?'<i class="soaTick" aria-hidden="true"></i>':'<b class="soaShut">Closed</b>')+'</li>';
      }
      function noteOf(rows){
        if(!SOAAccessControl.isLoaded())return'Checking whether SOA is open.';
        if(!SOAAccessControl.isOpen())return'New SOA requests are closed at the moment.';
        return rows.some(row=>row.state==='apply'||row.state==='sent')?'You can cancel a request as long as it has not passed.':'';
      }
      function draw(){
        if(!sheet)return;
        if(!sheet.element.isConnected){sheet=null;return}
        const rows=rowsOf(recordOf(sheet.key));
        /* logged out, or the semester is gone: nothing left to show */
        if(!rows.length){if(!sheet.element.hidden){sheet=null;PhoneApp.closePage()}return}
        const note=noteOf(rows),html=siteWordsHtml(SiteText.get('soa.text'),SiteText.get('soa.rules'))+'<ul class="soaRows">'+rows.map(rowHtml).join('')+'</ul>'+(note?'<p class="soaNote">'+note+'</p>':'');
        sheet.rows=rows;
        if(html===sheet.html)return;
        const inside=sheet.body.contains(document.activeElement);
        sheet.html=html;
        sheet.body.innerHTML=html;
        if(inside)sheet.element.focus({preventScroll:true});
      }
      function open(key){
        const record=recordOf(key),item=phoneSemesters().find(entry=>entry.key===key),house=phoneHouse();
        if(!record||!rowsOf(record).length)return;
        const element=document.createElement('div'),title='SOA for '+item.title;
        asked.clear();
        element.className='apSheet cpSheet soaSheet'+(house?' dorm-'+house:'');
        element.tabIndex=-1;
        element.setAttribute('role','dialog');
        element.setAttribute('aria-modal','true');
        element.setAttribute('aria-label',title);
        element.innerHTML='<div class="apSheetBox"><h2>'+escapeHtml(title)+'</h2><div class="soaList" aria-live="polite"></div><button type="button" class="soaDone">Done</button></div>';
        sheet={element,key,body:element.querySelector('.soaList'),html:'',rows:[]};
        element.addEventListener('click',event=>{
          const press=event.target.closest('button');
          if(press&&press.dataset.soaAct)act(press.dataset.soaAct,sheet&&sheet.rows[Number(press.dataset.row)]);
          else if(press||!event.target.closest('.apSheetBox'))PhoneApp.closePage();
        });
        PhoneApp.layer(element);
        draw();
      }

      /* sending and cancelling go through the same functions as before. They
         report on a button, so they get one that is never shown and the sheet
         repeats what it says. */
      function act(kind,row){
        if(!row||working.has(row.key))return;
        if(kind==='cancel'){asked.clear();asked.add(row.key);draw();return}
        if(kind==='keep'){asked.delete(row.key);draw();return}
        const record=recordOf(sheet.key),shadow=document.createElement('button');
        if(!record)return;
        const follow=()=>{
          if(shadow.classList.contains('is-loading'))working.set(row.key,phoneCase(shadow.textContent).replace(/\.{3}$/,'…'));
          else{working.delete(row.key);watch.disconnect()}
          refresh();
        };
        const watch=new MutationObserver(follow);
        asked.delete(row.key);
        working.set(row.key,kind==='apply'?'Sending…':'Cancelling…');
        watch.observe(shadow,{attributes:true,attributeFilter:['class'],childList:true});
        draw();
        const run=kind==='apply'?submitSOAFromAcademic(record,row.subject,shadow):cancelSOAFromAcademic(record,row.subject,shadow);
        /* stopped before it was sent (logged out, closed meanwhile): the button never changed */
        Promise.resolve(run).then(follow,follow);
      }

      function refresh(){
        document.querySelectorAll('#asJourney .ajSoa').forEach(element=>{
          const rows=rowsOf(recordOf(element.dataset.soa));
          if(rows.length)dress(element,rows);
        });
        draw();
      }
      return{button,refresh};
    })();

    const PHONE_ACTIVITIES=[['Quidditch','quidditch','飛'],['Combat','combat','闘'],['Quest','quest','探'],['Shiken','shiken','試']];
    function phoneRecordBody(body,item){
      const record=item.record,subjects=record.subjects||[];
      const own=StudentPortalAuth.matchesStudent(currentStudentId);
      if(subjects.length){
        const results=acfElement('ajResults');
        subjects.forEach(subject=>{
          const mark=acfParseMark(subject.kanjiMark);
          const number=String(subject.numberMark==null||subject.numberMark===''?'-':subject.numberMark).trim();
          const row=acfElement('ajResult',
            '<span class="ajScore'+(mark.kanji?(mark.kanji.length>1?' is-long':'')+(mark.tone==='e'?' is-fail':'')+'" lang="ja">'+escapeHtml(mark.kanji):' is-raw">'+escapeHtml(mark.raw))+'</span>'+
            '<strong>'+escapeHtml(phoneTitle(subject.name||'-'))+'</strong><b>'+escapeHtml(number)+'</b>');
          const reading=[mark.letter,mark.reading].filter(Boolean).join(' · ');
          if(reading)row.title=reading;
          results.appendChild(row);
        });
        body.appendChild(results);
      }else body.appendChild(acfElement('ajNote','No subject result recorded for this semester.'));
      if(own&&isSOARetainedRecord(record))body.appendChild(createSOARetainedNotice(false));

      const participation=record.participation||{};
      body.appendChild(acfElement('ajSeals','<ul>'+PHONE_ACTIVITIES.map(([label,key,kanji])=>{
        const status=participation[key],code=status&&status.code||'NOT_PARTICIPATED';
        const state=code==='PARTICIPATED'?'yes':code==='NOT_ELIGIBLE'?'locked':'no';
        const words=phoneCase(status&&status.label||(state==='yes'?'Participated':state==='locked'?'Not eligible':'Not participated'));
        return '<li class="is-'+state+'" title="'+escapeHtml(words)+'"><span lang="ja" aria-hidden="true">'+kanji+'</span><strong>'+label+'</strong>'+(state==='locked'?'<em>'+escapeHtml(words)+'</em>':'<em class="apHidden">'+escapeHtml(words)+'</em>')+'</li>';
      }).join('')+'</ul>'));

      const actions=acfElement('ajActions',(record.achievements||[]).length?'<button type="button" data-go="honours" data-key="'+escapeHtml(item.key)+'">See Achievements</button>':'');
      const soa=PhoneSoa.button(item);
      if(soa){
        actions.classList.add('has-soa');
        actions.prepend(soa);
      }
      if(actions.childElementCount)body.appendChild(actions);
      const note=acfElement('ajHint',escapeHtml('Untuk melihat rapor, cek Academic Records.'));
      note.lang='id';
      body.appendChild(note);
    }

    function phoneDevotedBody(body,record){
      const file=acfDevotedRail(record).querySelector('.acfDevotedAction'),open=file.querySelector('button');
      body.appendChild(acfElement('ajDevoted','<p>Devoted Student Title</p><h3>'+escapeHtml(record.devotedStudentTitle||'-')+'</h3>'+
        '<dl><div><dt>Subject</dt><dd>'+escapeHtml(record.devotedStudentSubject||'-')+'</dd></div><div><dt>Score</dt><dd>'+escapeHtml(record.devotedStudentScore||'-')+'</dd></div></dl>'));
      file.classList.add('ajKoron');
      if(open)open.textContent='View Kōron';
      /* title, score and button share one card, with the cover behind them */
      const card=body.querySelector('.ajDevoted'),cover=koronCover(record);
      card.appendChild(file);
      if(cover){card.classList.add('has-cover');card.prepend(cover)}
    }

    /* ---------- pages opened from a semester: same header, smaller ---------- */
    function phoneRecordPage(options){
      const house=phoneHouse();
      const element=PhoneApp.page({title:options.title,className:'asPage '+options.className+(house?' dorm-'+house:''),
        html:'<div class="asHead"><span class="asLogo" aria-hidden="true"></span><span class="apPhoto asPhoto"></span><div class="asWho"><p class="asPageTitle" aria-hidden="true"></p><p class="asFacts"></p></div></div>'+options.html,
        mount:body=>{
          /* the pictures are already on the record underneath */
          [['asPhoto','.asPhoto'],['asLogo','.asLogo']].forEach(([id,place])=>{
            const box=body.querySelector(place);
            box.innerHTML=$(id).innerHTML;
            box.querySelectorAll('img').forEach(image=>{image.alt=''});
          });
          options.mount(body);
        }});
      const name=(title,sub)=>{
        element.setAttribute('aria-label',title);
        element.querySelector('h1').textContent=title;
        element.querySelector('.asPageTitle').textContent=title;
        element.querySelector('.asFacts').textContent=sub;
      };
      name(options.title,options.sub);
      element.addEventListener('scroll',()=>element.classList.toggle('is-scrolled',element.scrollTop>44),{passive:true});
      return{element,name};
    }

    /* ---------- point log ---------- */
    const phoneHas=(log,code)=>Boolean(log&&log[code]&&log[code].hasValue);
    /* "09 Dec 2026, 11:20" -> date and time */
    function phoneStamp(log){
      const raw=String(log&&log.date||'-');
      const match=raw.match(/^(.*\d)\s*,?\s+(\d{1,2}[:.]\d{2}(?::\d{2})?)$/);
      return{date:match?match[1]:raw,time:match?match[2]:''};
    }
    function phoneValues(log,kind){
      return PHONE_CODES.filter(code=>phoneHas(log,code)&&(kind==='all'||kind===code)).map(code=>{
        const label=String(log[code].text||'');
        return '<b class="'+code+(/^\s*[-−]/.test(label)?' is-minus':'')+'">'+phoneFigure(label,code.toUpperCase())+'</b>';
      }).join('');
    }
    function openPhonePoints(){
      const data=phoneRecord.points||{},logs=Array.isArray(data.logs)?data.logs:[],number=phoneSemesterNumber(data.semesterTitle);
      const usable=PHONE_CODES.filter(code=>logs.some(log=>phoneHas(log,code)));
      let kind='all';
      phoneRecordPage({title:(number<0?'':number+' A.R. ')+'Point Log',sub:phonePeriodDates(data.semesterTitle)||'Current semester',className:'asPointPage',html:
        '<dl class="asTotals">'+PHONE_CODES.map(code=>'<div class="'+code+'"><dt>Total '+code.toUpperCase()+'</dt><dd>'+phoneTotal(code)+'</dd></div>').join('')+'</dl>'+
        (usable.length>1?'<div class="apChips"></div>':'')+'<div class="asDays"></div>'+
        (data.spreadsheetUpdatedAt?'<p class="apFine">Updated '+escapeHtml(data.spreadsheetUpdatedAt)+'</p>':''),
        mount:body=>{
          const chips=body.querySelector('.apChips');
          const draw=()=>{
            if(chips)chips.innerHTML=['all'].concat(usable).map(code=>'<button type="button" aria-pressed="'+(code===kind)+'" class="'+(code===kind?'is-on':'')+'" data-kind="'+code+'">'+(code==='all'?'All':code.toUpperCase())+'</button>').join('');
            /* one group per date, newest first as delivered */
            const days=[];
            logs.filter(log=>kind==='all'||phoneHas(log,kind)).forEach(log=>{
              const stamp=phoneStamp(log);
              if(!days.length||days[days.length-1].date!==stamp.date)days.push({date:stamp.date,items:[]});
              /* "[BONUS] SENI MANTRA" -> the entry, with Bonus as its small label */
              const full=String(log&&log.description||'-').trim(),tag=full.match(/^\[\s*([^\]]{2,16}?)\s*\]\s*(\S.*)$/);
              const note=[escapeHtml(stamp.time),tag?'<i>'+escapeHtml(phoneTitle(tag[1]))+'</i>':''].filter(Boolean).join(' · ');
              days[days.length-1].items.push('<li><div><p>'+escapeHtml(phoneTitle(tag?tag[2]:full))+'</p>'+(note?'<em>'+note+'</em>':'')+'</div><span>'+phoneValues(log,kind)+'</span></li>');
            });
            body.querySelector('.asDays').innerHTML=days.length?days.map(day=>{
              const part=day.date.match(/^0?(\d{1,2})\s+(\p{L}{3})/u);
              return '<section><h2'+(part?' aria-label="'+escapeHtml(day.date)+'"><b>'+part[1]+'</b><span>'+escapeHtml(PHONE_MONTHS[part[2].toUpperCase()]||part[2])+'</span>':' class="is-text">'+escapeHtml(day.date))+'</h2><ul>'+day.items.join('')+'</ul></section>';
            }).join(''):'<p class="apEmpty">'+escapeHtml(data.message||'No point log found.')+'</p>';
          };
          if(chips)chips.addEventListener('click',event=>{const button=event.target.closest('[data-kind]');if(button){kind=button.dataset.kind;draw()}});
          draw();
        }});
    }

    /* ---------- achievements: one certificate per title ---------- */
    /* "透明者 (Tōmeisha / Jiwa yang Jernih)" and
       "至誠の士 — Shisei no Shi (The Unwavering Warrior)" -> name, reading, meaning */
    function phoneHonour(item){
      const raw=String(item&&item.title||'').trim(),source=formatAchievementTitleCase(item&&item.achievement||'-');
      if(!PhoneApp.known(raw))return{name:source,lines:[],source:''};
      const japanese=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
      const match=raw.match(/^([^(（]+?)\s*[(（]\s*(.+?)\s*[)）]$/u);
      const head=(match?match[1]:raw).split(/\s+[—–-]\s+/),lines=match?match[2].split(/\s*\/\s*/):[];
      if(!japanese.test(head[0]))return{name:match?match[1]:raw,lines,source};
      return{name:head[0],kanji:true,lines:head.slice(1).concat(lines).filter(Boolean),source};
    }
    /* the emblem that belongs to the subject; events and the rest have the castle */
    const HONOUR_ART=[[/HISTORY/,'history'],[/ELEMENT/,'elements'],[/INCANTATION/,'incantation'],[/CELESTIAL|NAVIGATING/,'celestial'],[/ALCHEM/,'alchemy'],[/WARRIOR|SURVIVAL/,'warrior'],
      [/YOKAI/,'yokai'],[/MAGITECH/,'magitech'],[/SORCERY/,'sorcery'],[/DARK\s*ENERGY/,'energy'],[/EIKEN/,'health']];
    const honourArt=value=>{const name=String(value||'').normalize('NFKC').toUpperCase(),found=HONOUR_ART.find(([pattern])=>pattern.test(name));return found?found[1]:'castle'};
    function openPhoneHonours(key){
      const groups=phoneSemesters().filter(item=>item.record&&!item.devoted&&(item.record.achievements||[]).length);
      let current=groups.find(item=>item.key===key)||groups[0];
      if(!current)return;
      const title=item=>item.title+' Achievements';
      const sub=item=>[gakuseiYear(PhoneApp.known(item.record.nenseiLabel)),item.record.achievements.length+(item.record.achievements.length===1?' title':' titles')].filter(Boolean).join(' · ');
      const page=phoneRecordPage({title:title(current),sub:sub(current),className:'asHonourPage',html:(groups.length>1?'<div class="apChips"></div>':'')+'<div class="asHonours"></div>',
        mount:body=>{
          const chips=body.querySelector('.apChips');
          const draw=()=>{
            if(chips)chips.innerHTML=groups.map(item=>'<button type="button" aria-pressed="'+(item===current)+'" class="'+(item===current?'is-on':'')+'" data-key="'+escapeHtml(item.key)+'">'+escapeHtml(item.title)+'</button>').join('');
            body.querySelector('.asHonours').innerHTML=current.record.achievements.map(item=>Object.assign(phoneHonour(item),{art:honourArt(item&&item.achievement)})).map(honour=>
              '<article data-art="'+honour.art+'"><div><h2'+(honour.kanji?' lang="ja"'+(honour.name.length>9?' class="is-longer"':honour.name.length>7?' class="is-long"':''):' class="is-latin"')+'>'+escapeHtml(honour.name)+'</h2>'+
              honour.lines.map((line,index)=>'<p'+(index||!honour.kanji?'':' class="is-reading"')+'>'+escapeHtml(line)+'</p>').join('')+
              (honour.source?'<em>'+escapeHtml(honour.source)+'</em>':'')+'</div></article>').join('');
          };
          if(chips)chips.addEventListener('click',event=>{
            const button=event.target.closest('[data-key]');
            if(!button)return;
            current=groups.find(item=>item.key===button.dataset.key)||current;
            draw();
            page.name(title(current),sub(current));
            page.element.scrollTop=0;
          });
          draw();
          const on=chips&&chips.querySelector('.is-on');
          if(on)requestAnimationFrame(()=>on.scrollIntoView({block:'nearest',inline:'center'}));
        }});
    }


    function applyGraduatedLayout(isGraduated){
      const graduated=Boolean(isGraduated);
      const grid=$('resultGrid');
      const infoGrid=$('studentInfoGrid');
      const wideSections=$('graduatedWideSections');
      const occupationCard=$('occupationCard');
      const academicCard=$('academicCardPanel');
      const pointPanel=$('studentPointPanel');

      if(grid)grid.classList.toggle('graduatedLayout',graduated);
      if(pointPanel)pointPanel.classList.toggle('hidden',graduated);

      if(!infoGrid||!wideSections||!occupationCard||!academicCard)return;

      /* V70 mobile has its own direct-flow cards for occupations/life path
         and media. Desktop source nodes remain hidden state holders; only Point
         Log and Academic Records are moved into the swipe deck. */
      if(MobileSwipeApp.isActive()){
        if(occupationCard.parentElement!==infoGrid)infoGrid.appendChild(occupationCard);
        wideSections.classList.add('hidden');
        MobileSwipeApp.sync();
        return;
      }

      if(graduated){
        wideSections.classList.remove('hidden');
        if(occupationCard.parentElement!==wideSections)wideSections.appendChild(occupationCard);
        if(academicCard.parentElement!==wideSections)wideSections.appendChild(academicCard);
      }else{
        /* V161 — desktop: Academic Records get their own full-width row under
           the profile / ID card / point log columns, so both columns stay
           balanced instead of one very long left column. */
        if(occupationCard.parentElement!==infoGrid)infoGrid.appendChild(occupationCard);
        wideSections.classList.remove('hidden');
        if(academicCard.parentElement!==wideSections)wideSections.appendChild(academicCard);
      }
    }

    function renderOccupations(items){const title=$('occupationSectionTitle');if(title)title.textContent='Side Occupations';const box=$('occupationList');box.classList.remove('lifeAfterGraduation');box.innerHTML='';if(!items.length){box.innerHTML='<div class="empty">No occupation data was found.</div>';return}items.forEach((item,index)=>{const card=document.createElement('div');card.className='occupation'+(items.length===1?' single':'');if(items.length>1){const no=document.createElement('div');no.className='occupationNo';no.textContent=String(index+1).padStart(2,'0');card.appendChild(no)}const info=document.createElement('div');info.innerHTML='<div class="workplace">'+escapeHtml(item.workplace||'-')+'</div><div class="position">'+escapeHtml(item.position||'-')+'</div>';card.appendChild(info);box.appendChild(card)})}

    function renderLifeAfterGraduation(postGraduationId,isResidentActive){
      const title=$('occupationSectionTitle');
      const box=$('occupationList');
      if(title)title.textContent='LIFE AFTER GRADUATION';
      box.classList.add('lifeAfterGraduation');
      box.innerHTML='';

      const residentId=String(postGraduationId||'').trim();
      const hasResidentId=Boolean(residentId);
      const residentActive=Boolean(hasResidentId&&isResidentActive);
      const card=document.createElement('div');
      card.className='lifeAfterGraduationCard';

      const sigil=document.createElement('div');
      sigil.className='lifeAfterGraduationSigil';
      sigil.textContent=hasResidentId?'JMC':'∞';

      const content=document.createElement('div');
      content.className='lifeAfterGraduationContent';
      const eyebrow=document.createElement('div');
      eyebrow.className='lifeAfterGraduationEyebrow';

      const narrative=document.createElement('div');
      narrative.className='lifeAfterGraduationNarrative';

      if(!hasResidentId){
        eyebrow.textContent='BEYOND JMC';
        narrative.textContent='Upon graduation, destiny may lead this Gakusei either back to the ordinary world or onward to life as an adult wizard under the auspices of JMC.';
      }else if(residentActive){
        eyebrow.textContent='POST-GRADUATION RESIDENCY';
        narrative.textContent='Upon graduation, destiny guided this Gakusei to JMC, where they were welcomed as a resident under ID '+residentId+'.';
      }else{
        eyebrow.textContent='RESIDENCY CONCLUDED';
        narrative.textContent='After graduation, this Gakusei embraced life within JMC for a time, under Resident ID '+residentId+', before ultimately choosing a new path, voluntarily withdrawing their residency and returning to the ordinary world.';
      }

      content.appendChild(eyebrow);
      content.appendChild(narrative);
      card.appendChild(sigil);
      card.appendChild(content);
      box.appendChild(card);
    }

    function renderAcademic(data){
      const box=$('academicRecords');

      /*
       * Hanya semester yang benar-benar memiliki sumber data
       * yang ditampilkan pada website.
       *
       * Record dengan sourceAvailable === false tidak ditampilkan,
       * karena siswa bisa saja sudah lulus, drop out, atau memang
       * tidak lagi tercatat pada semester berikutnya.
       */
      const allRecords=Array.isArray(data.records)?data.records:[];
      const records=allRecords.filter(record=>
        record &&
        record.sourceAvailable!==false
      );

      const recordedCount=records.length;

      box.innerHTML='';
      text('academicCount',recordedCount+' RECORDED');
      $('transcriptButton').disabled=recordedCount<1;
      $('transcriptButton').textContent='VIEW ACADEMIC RECORDS';

      if(!records.length){
        box.innerHTML=
          '<div class="empty">'+
            escapeHtml(
              data.message||
              'No recorded academic semester was found for this student.'
            )+
          '</div>';
        return;
      }

      /* V163 — every semester is one full-width "folio": identity rail on the
         left, open content on the right. Data and actions are unchanged. */
      const soaWords=!PhoneApp.isPhone()&&StudentPortalAuth.matchesStudent(currentStudentId)&&records.some(isSOAPromotedRecord)?siteWordsHtml(SiteText.get('soa.text'),SiteText.get('soa.rules')):'';
      if(soaWords)box.appendChild(acfElement('acfSoaWords','<h3>SOA</h3>'+soaWords));
      records.forEach(record=>{
        const devoted=record.recordType==='GRADUATED_DEVOTED';
        const card=document.createElement('section');
        card.className='acf'+(devoted?' acf--devoted':'');
        card.setAttribute('aria-label',String(record.semesterTitle||'Academic record'));
        card.appendChild(devoted?acfDevotedRail(record):acfRail(record));
        card.appendChild(devoted?acfDevotedMain(record):acfMain(record));
        const cover=devoted?koronCover(record):null;
        if(cover){card.classList.add('has-cover');card.prepend(cover)}
        box.appendChild(card);
      });
    }

    function acfElement(className,html){
      const element=document.createElement('div');
      element.className=className;
      if(html!=null)element.innerHTML=html;
      return element;
    }

    function acfRail(record){
      const rail=acfElement('acfRail');
      const title=String(record.semesterTitle||'-').trim();
      const match=title.match(/^(\d{1,3})\s*(A\.?\s?R\.?)\s*(?:[•·|:–—-]\s*)?(.*)$/i);
      rail.appendChild(acfElement('acfYear',match
        ?'<span class="acfYearNo">'+escapeHtml(match[1])+'</span><span class="acfYearUnit">'+escapeHtml(match[2])+'</span>'
        :'<span class="acfYearText">'+escapeHtml(title)+'</span>'));
      if(match&&match[3])rail.appendChild(acfElement('acfYearSub',escapeHtml(match[3])));
      rail.appendChild(acfElement('acfNensei',yearHtml(gakuseiYear(record.nenseiLabel||'-'))));

      const facts=acfElement('acfFacts');
      facts.appendChild(acfElement('acfFact',
        '<span>Grade Status</span><strong class="acfStatus '+gradeClass(record.gradeStatus)+'">'+escapeHtml(record.gradeStatus||'-')+'</strong>'));
      facts.appendChild(acfElement('acfFact',
        '<span>Ranking Result</span><strong class="acfRank '+rankClass(record.rankingResult)+'">'+escapeHtml(record.rankingResult||'-')+'</strong>'));
      rail.appendChild(facts);

      return rail;
    }

    /* "A / 秀 (Shū)" -> letter, kanji and reading. Unknown formats stay as text. */
    function acfParseMark(value){
      const raw=String(value==null?'':value).normalize('NFKC').replace(/\s+/g,' ').trim();
      const full=raw.match(/^([A-Z][+-]?)\s*\/\s*([^\s(]+)\s*(?:\(\s*([^)]+?)\s*\))?$/i);
      const kanji=full?full[2]:(/^\p{Script=Han}{1,3}$/u.test(raw)?raw:'');
      if(!kanji)return{raw:raw||'-',tone:'x'};
      const byKanji={'秀':'a','優':'b','良':'c','可':'d','不可':'e'};
      const letter=full?full[1].toUpperCase():'';
      const byLetter=/^[A-E]/.test(letter)?letter.charAt(0).toLowerCase():'';
      return{raw,letter,kanji,reading:full&&full[3]||'',tone:byLetter||byKanji[kanji]||'x'};
    }

    function acfMain(record){
      const main=acfElement('acfMain');

      const activity=acfElement('acfActivity','<div class="acfActivityLabel">Activity Participation</div>');
      const participation=record.participation||{};
      [['Quidditch',participation.quidditch],['Combat',participation.combat],['Quest',participation.quest],['Shiken',participation.shiken]]
        .forEach(([name,status])=>{
          const code=status&&status.code||'NOT_PARTICIPATED';
          const state=code==='PARTICIPATED'?'yes':code==='NOT_ELIGIBLE'?'locked':'no';
          const label=status&&status.label||(state==='yes'?'PARTICIPATED':state==='locked'?'NOT ELIGIBLE':'NOT PARTICIPATED');
          activity.appendChild(acfElement('acfActivityItem is-'+state,
            '<i aria-hidden="true"></i><div><strong>'+escapeHtml(name)+'</strong><span>'+escapeHtml(label)+'</span></div>'));
        });
      main.appendChild(activity);

      const soaOwnRecord=StudentPortalAuth.matchesStudent(currentStudentId);
      const soaAccess=soaOwnRecord&&isSOAPromotedRecord(record);
      const soaRetained=soaOwnRecord&&isSOARetainedRecord(record);
      const columns=acfElement('acfColumns'+(soaAccess?' has-soa':''));

      const subjects=acfElement('acfSubjects',
        '<div class="acfHead"><h4>Subject Results</h4><span>Score in Number</span><span>Score in Kanji</span>'+
        (soaAccess?'<span>SOA</span>':'')+'</div>');
      (record.subjects||[]).forEach(subject=>{
        const mark=acfParseMark(subject.kanjiMark);
        const number=String(subject.numberMark==null||subject.numberMark===''?'-':subject.numberMark);
        const score=/^\d+(?:[.,]\d+)?$/.test(number.trim())?Math.min(100,Number(number.replace(',','.'))):null;
        const row=acfElement('acfRow tone-'+mark.tone,
          '<div class="acfName">'+escapeHtml(subject.name||'-')+'</div>'+
          '<div class="acfScore">'+
            (score===null?'':'<span class="acfBar" aria-hidden="true"><i style="width:'+score+'%"></i></span>')+
            '<b>'+escapeHtml(number)+'</b>'+
          '</div>'+
          '<div class="acfMark">'+(mark.kanji
            ?'<span class="acfSeal'+(mark.kanji.length>1?' is-long':'')+'" lang="ja">'+escapeHtml(mark.kanji)+'</span>'+
              '<span class="acfMarkText">'+(mark.letter?'<b>'+escapeHtml(mark.letter)+'</b>':'')+(mark.reading?'<em>'+escapeHtml(mark.reading)+'</em>':'')+'</span>'
            :'<span class="acfMarkRaw">'+escapeHtml(mark.raw)+'</span>')+
          '</div>');
        if(soaAccess)row.appendChild(createSOAActionCell(record,subject,false));
        subjects.appendChild(row);
      });
      if(!(record.subjects||[]).length)subjects.appendChild(acfElement('acfEmpty','<p>No subject result recorded for this semester.</p>'));
      columns.appendChild(subjects);
      columns.appendChild(acfHonours(record));
      main.appendChild(columns);
      if(soaRetained)main.appendChild(createSOARetainedNotice(false));
      return main;
    }

    function acfHonours(record){
      const achievements=Array.isArray(record&&record.achievements)?record.achievements:[];
      const panel=acfElement('acfHonours','<div class="acfHead"><h4>Semester Achievements</h4></div>');
      if(!achievements.length){
        panel.appendChild(acfElement('acfEmpty','<p>No achievement recorded for this semester.</p>'));
        return panel;
      }
      const list=acfElement('acfHonourList');
      achievements.forEach(item=>{
        const title=String(item&&item.title||'-').trim();
        /* "透明者 (Tōmeisha / Jiwa yang Jernih)" -> headline + reading */
        const match=title.match(/^([^()（）]*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][^()（）]*?)\s*[(（]\s*(.+?)\s*[)）]$/u);
        const japanese=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(match?match[1]:title);
        list.appendChild(acfElement('acfHonour',
          '<i aria-hidden="true"></i><div>'+
            '<div class="acfHonourTitle'+(japanese?' is-jp" lang="ja':'')+'">'+escapeHtml(match?match[1]:title)+'</div>'+
            (match?'<div class="acfHonourMeaning">'+escapeHtml(match[2].replace(/\s*\/\s*/g,' — '))+'</div>':'')+
            '<div class="acfHonourFor">'+escapeHtml(formatAchievementTitleCase(item&&item.achievement||'-'))+'</div>'+
          '</div>'));
      });
      panel.appendChild(list);
      if(achievements.length>ACF_VISIBLE_HONOURS)acfCapHonours(panel,list,achievements.length);
      return panel;
    }

    /* V167 — at most two achievements are visible; the rest scroll inside the
       list, so one long list no longer stretches the whole semester card. */
    const ACF_VISIBLE_HONOURS=2;
    function acfCapHonours(panel,list,total){
      panel.classList.add('is-scroll');
      panel.querySelector('.acfHead').appendChild(Object.assign(document.createElement('span'),{textContent:total+' TOTAL'}));
      list.tabIndex=0;
      list.setAttribute('role','region');
      list.setAttribute('aria-label','Semester achievements, '+total+' total, scrollable');
      const last=list.children[ACF_VISIBLE_HONOURS-1];
      const fit=()=>{
        if(!list.offsetWidth)return;
        const height=last.getBoundingClientRect().bottom-list.getBoundingClientRect().top+list.scrollTop;
        if(height>0)list.style.setProperty('--acf-cap',Math.floor(height)+'px');
      };
      const markEnd=()=>panel.classList.toggle('is-end',list.scrollTop+list.clientHeight>=list.scrollHeight-2);
      list.addEventListener('scroll',markEnd,{passive:true});
      /* item heights change with the window width and once web fonts arrive */
      if(typeof ResizeObserver==='function'){
        const observer=new ResizeObserver(fit);
        Array.from(list.children).slice(0,ACF_VISIBLE_HONOURS).forEach(item=>observer.observe(item));
      }else requestAnimationFrame(fit);
    }

    function acfDevotedRail(record){
      const rail=acfElement('acfRail');
      rail.appendChild(acfElement('acfDevotedSeal','<span lang="ja">専</span>'));
      rail.appendChild(acfElement('acfDevotedName',escapeHtml(String(record.semesterTitle||'Devoted Student').split(/\s*[•·]\s*/)[0])));
      rail.appendChild(acfElement('acfNensei',yearHtml(gakuseiYear(record.nenseiLabel||'-'))));

      const media=record.devotedStudentFile||{};
      const action=acfElement('acfDevotedAction','<span>Devoted Student Kōron</span>');
      if(media.raw){
        const button=document.createElement('button');
        button.type='button';
        button.className='devotedStudentFileButton acfButton';
        button.textContent='VIEW KŌRON';
        button.addEventListener('click',()=>openDevotedStudentFile(media,record.devotedStudentCover||{}));
        action.appendChild(button);
      }else{
        action.appendChild(acfElement('acfUnavailable','KŌRON UNAVAILABLE'));
      }
      rail.appendChild(action);
      return rail;
    }

    /* the student's own Kōron cover, dimmed, behind the Devoted Student block */
    function koronCover(record){
      const urls=mediaImageUrls(record&&record.devotedStudentCover);
      if(!urls.length)return null;
      const art=acfElement('koronArt'),image=new Image();
      art.setAttribute('aria-hidden','true');
      image.alt='';image.referrerPolicy='no-referrer';image.decoding='async';
      image.addEventListener('load',()=>art.classList.add('is-ready'));
      art.appendChild(image);
      loadImageFallback(image,PhoneApp.sized(urls,1200),()=>art.remove());
      return art;
    }

    function acfDevotedMain(record){
      return acfElement('acfMain acfDevotedMain',
        '<div class="acfThesis">'+
          '<div class="acfThesisEyebrow">Culminating Scholarly Work</div>'+
          '<div class="acfThesisLabel">Devoted Student Title</div>'+
          '<div class="acfThesisTitle">'+escapeHtml(record.devotedStudentTitle||'-')+'</div>'+
          '<div class="acfThesisLabel">Devoted Student Subject</div>'+
          '<div class="acfThesisSubject">'+escapeHtml(record.devotedStudentSubject||'-')+'</div>'+
          '<p>A final testament of study, discipline, and magical devotion.</p>'+
        '</div>'+
        '<div class="acfDevotedScore">'+
          '<span>Devoted Student Score</span>'+
          '<strong>'+escapeHtml(record.devotedStudentScore||'-')+'</strong>'+
          '<em>Final Devotion Score</em>'+
        '</div>');
    }

    function formatAchievementTitleCase(value){
      const raw=String(value==null?'':value)
        .normalize('NFKC')
        .replace(/\s+/g,' ')
        .trim();
      if(!raw||raw==='-')return raw||'-';

      let text=raw.toLocaleLowerCase('en-US');
      text=text.replace(/(^|[\s/\\|(\[{\-]+)(\p{L})/gu,(match,prefix,letter)=>
        prefix+letter.toLocaleUpperCase('en-US')
      );

      text=text.replace(
        /\b(And|As|At|But|By|For|From|In|Nor|Of|On|Or|Per|The|To|Via|Vs)\b/g,
        word=>word.toLocaleLowerCase('en-US')
      );
      text=text.replace(/^\p{L}/u,letter=>letter.toLocaleUpperCase('en-US'));
      text=text.replace(/([:;!?]\s+)(\p{L})/gu,(match,prefix,letter)=>
        prefix+letter.toLocaleUpperCase('en-US')
      );

      const acronymMap={
        Gp:'GP',Rp:'RP',Fhp:'FHP',Soa:'SOA',Mjp:'MJP',Jmc:'JMC',Mvp:'MVP',
        Id:'ID',Ai:'AI',Ar:'AR',It:'IT',Ui:'UI',Ux:'UX',Pdf:'PDF',Png:'PNG'
      };
      Object.keys(acronymMap).forEach(key=>{
        text=text.replace(new RegExp('\\b'+key+'\\b','g'),acronymMap[key]);
      });
      text=text.replace(/A\.r\./gi,'A.R.');
      return text;
    }

    function gradeClass(value){const v=String(value||'').toUpperCase();return v.includes('PROMOTED')?'promoted':v.includes('RETAINED')?'retained':''}
    function rankClass(value){return rankTone(value)}

/* opens the academic records of the student as a book */
async function downloadTranscript(button){
  if(pdfBusy||!currentStudentId)return;
  pdfBusy=true;
  const old=button&&button.textContent||'';
  if(button){
    button.disabled=true;
    button.textContent='PREPARING REVIEW...';
  }
  showPdf('Preparing the academic records...');

  try{
    if(!currentAcademicReady&&academicLoadPromise){
      showPdf('Waiting for academic records to finish synchronizing...');
      await academicLoadPromise;
    }

    /*
     * Re-check global publication immediately before the book is made.
     * An Admin unpublish made on another device therefore cannot be bypassed
     * by a stale page that was already open.
     */
    await AcademicPublicationControl.reload();
    const payload=AcademicPublicationControl.filterPdfPayload(await GakuseiDataService.getAcademicPdfPayload(currentStudentId,'','transcript'));
    if(!Array.isArray(payload.records)||!payload.records.length){
      throw new Error('These academic records are not published yet.');
    }

    await buildAcademicPdf(payload);
    setStatus('The academic records are ready in the review window.');
  }catch(error){
    console.error(error);
    setStatus('Document error: '+(error.message||error));
  }finally{
    pdfBusy=false;
    hidePdf();
    if(button){
      button.disabled=false;
      button.textContent=old||'VIEW ACADEMIC RECORDS';
    }
  }
}

    function renderIdCard(media,isGraduated){const preview=$('idCardPreview'),action=$('idCardAction'),title=$('studentMediaTitle');const graduated=Boolean(isGraduated);if(title)title.textContent=graduated?'STUDY COMPLETION CERTIFICATE':'Gakusei ID Card / Nametag';preview.innerHTML='';action.innerHTML='';action.classList.add('hidden');const emptyLabel=graduated?'CERTIFICATE UNAVAILABLE':'ID CARD UNAVAILABLE';const previewEmpty=graduated?'CERTIFICATE PREVIEW UNAVAILABLE':'ID CARD PREVIEW UNAVAILABLE';if(!media||!media.raw){preview.innerHTML='<div class="empty">'+emptyLabel+'</div>';return}const urls=mediaImageUrls(media);if(urls.length){const img=new Image();img.alt=graduated?'Study Completion Certificate':'Gakusei ID Card';img.referrerPolicy='no-referrer';preview.appendChild(img);loadImageFallback(img,urls,()=>{preview.innerHTML='<div class="empty">'+previewEmpty+'</div>'})}else{preview.innerHTML='<div class="empty">'+previewEmpty+'</div>'}if(media.url){const a=document.createElement('a');a.href=media.url;a.target='_blank';a.rel='noopener';a.className='openButton gradientButton';a.textContent=graduated?'OPEN STUDY COMPLETION CERTIFICATE':'OPEN ID CARD / NAMETAG';action.appendChild(a);action.classList.remove('hidden')}}
    function openDevotedStudentFile(media,coverMedia){
      const modal=$('devotedFileModal');
      const viewer=$('devotedFileViewer');
      if(!modal||!viewer)return;
      viewer.innerHTML='';
      viewer.classList.toggle('hasKoronCover',Boolean(coverMedia&&coverMedia.raw));

      const appendKoronCover=()=>{
        if(!coverMedia||!coverMedia.raw)return;
        const section=document.createElement('section');
        section.className='devotedKoronPreviewSection devotedKoronCoverSection';

        const label=document.createElement('div');
        label.className='devotedKoronPreviewLabel';
        label.textContent='KŌRON COVER';
        section.appendChild(label);

        const canvas=document.createElement('div');
        canvas.className='devotedKoronCoverCanvas';
        section.appendChild(canvas);

        const urls=mediaImageUrls(coverMedia);
        if(urls.length){
          const img=new Image();
          img.className='devotedKoronCoverImage';
          img.alt='Devoted Student Kōron Cover';
          img.referrerPolicy='no-referrer';
          img.draggable=false;
          img.addEventListener('contextmenu',event=>event.preventDefault());
          canvas.appendChild(img);
          loadImageFallback(img,urls,()=>{
            canvas.innerHTML='<div class="devotedFileEmpty">Kōron cover cannot be previewed in the browser.</div>';
          });
        }else{
          canvas.innerHTML='<div class="devotedFileEmpty">Kōron cover cannot be previewed in the browser.</div>';
        }

        viewer.appendChild(section);
      };

      const appendKoronContent=()=>{
        const section=document.createElement('section');
        section.className='devotedKoronPreviewSection devotedKoronContentSection';

        if(coverMedia&&coverMedia.raw){
          const label=document.createElement('div');
          label.className='devotedKoronPreviewLabel';
          label.textContent='KŌRON';
          section.appendChild(label);
        }

        const content=document.createElement('div');
        content.className='devotedKoronContentCanvas';
        section.appendChild(content);

        if(!media||!media.raw){
          content.innerHTML='<div class="devotedFileEmpty">Devoted Student Kōron is unavailable.</div>';
        }else if(media.fileId){
          const frame=document.createElement('iframe');
          frame.className='devotedFileFrame';
          frame.title='Devoted Student Kōron Preview';
          frame.referrerPolicy='no-referrer';
          frame.src='https://drive.google.com/file/d/'+encodeURIComponent(media.fileId)+'/preview';
          frame.setAttribute('allow','autoplay');
          frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms');
          content.appendChild(frame);
        }else{
          const urls=mediaImageUrls(media);
          if(urls.length){
            const img=new Image();
            img.className='devotedFileImage';
            img.alt='Devoted Student Kōron Preview';
            img.referrerPolicy='no-referrer';
            img.draggable=false;
            img.addEventListener('contextmenu',event=>event.preventDefault());
            content.appendChild(img);
            loadImageFallback(img,urls,()=>{
              content.innerHTML='<div class="devotedFileEmpty">This file cannot be previewed in the browser.</div>';
            });
          }else if(media.url){
            const frame=document.createElement('iframe');
            frame.className='devotedFileFrame';
            frame.title='Devoted Student Kōron Preview';
            frame.referrerPolicy='no-referrer';
            frame.src=media.url;
            frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms');
            content.appendChild(frame);
          }else{
            content.innerHTML='<div class="devotedFileEmpty">This file cannot be previewed in the browser.</div>';
          }
        }

        viewer.appendChild(section);
      };

      appendKoronCover();
      appendKoronContent();

      modal.classList.remove('hidden');
      document.body.classList.add('devoted-file-open');
    }

    function closeDevotedStudentFile(){
      const modal=$('devotedFileModal');
      const viewer=$('devotedFileViewer');
      if(modal)modal.classList.add('hidden');
      if(viewer)viewer.innerHTML='';
      document.body.classList.remove('devoted-file-open');
    }

    function renderPoints(data){const totals=data.totals||{};text('semesterBadge',data.semesterTitle||'CURRENT SEMESTER');text('totalGp',pointTotal(totals.gp,'GP'));text('totalRp',pointTotal(totals.rp,'RP'));text('totalFhp',pointTotal(totals.fhp,'FHP'));text('pointUpdated',data.spreadsheetUpdatedAt?'Updated: '+data.spreadsheetUpdatedAt:'');const box=$('pointLogs');box.innerHTML='';const logs=Array.isArray(data.logs)?data.logs:[];if(!logs.length){box.innerHTML='<div class="empty">'+escapeHtml(data.message||'No point log found.')+'</div>';return}logs.forEach(item=>{const row=document.createElement('div');row.className='logItem';const chips=[['gp',item.gp],['rp',item.rp],['fhp',item.fhp]].filter(x=>x[1]&&x[1].hasValue).map(x=>'<span class="chip '+x[0]+'">'+escapeHtml(x[1].text)+'</span>').join('');row.innerHTML='<div class="logDate">'+escapeHtml(item.date||'-')+'</div><div><div class="logDesc">'+escapeHtml(item.description||'-')+'</div><div class="chips">'+chips+'</div></div>';box.appendChild(row)})}
    function pointTotal(value,code){let v=String(value==null||value===''?'0':value).trim().replace(new RegExp(code+'$','i'),'').trim();return(v||'0')+code}

    /* the General dropdown belongs to the desktop header; phones use the gate */
    function toggleGeneralMenu(event){
      if(event)event.stopPropagation();
      const menu=$('generalMenu');
      const panel=$('generalMenuPanel');
      const button=$('generalMenuButton');
      if(!menu||!panel)return;
      const willOpen=panel.classList.contains('hidden');
      panel.classList.toggle('hidden',!willOpen);
      menu.classList.toggle('open',willOpen);
      if(button)button.setAttribute('aria-expanded',willOpen?'true':'false');
    }

    function closeGeneralMenu(){
      const menu=$('generalMenu');
      const panel=$('generalMenuPanel');
      const button=$('generalMenuButton');
      if(panel)panel.classList.add('hidden');
      if(menu)menu.classList.remove('open');
      if(button)button.setAttribute('aria-expanded','false');
    }

    function openPromotionRecapFromMenu(){
      closeGeneralMenu();
      openPromotionRecap();
    }

    /* =====================================================
       V165 — GRADUATED GAKUSEI (alumni register)
       ===================================================== */
    let graduatedLoadToken=0;

    function openGraduatedGakuseiFromMenu(){
      closeGeneralMenu();
      openGraduatedGakusei();
    }

    async function openGraduatedGakusei(){
      closePromotionRecap();
      const token=++graduatedLoadToken;
      const content=$('graduatedContent');
      $('graduatedModal').classList.remove('hidden');
      $('graduatedModal').querySelector('.gradCard').scrollTop=0;
      text('graduatedModalSub',SiteText.get('graduated.text'));
      content.scrollTop=0;
      content.innerHTML='<div class="gradLoading" role="status"><span class="gradSrOnly">Loading alumni register</span><i></i><i></i><i></i><i></i></div>';
      $('graduatedModalClose').focus({preventScroll:true});

      const data=await GakuseiDataService.getGraduatedGakusei();
      if(token!==graduatedLoadToken)return;
      if(!data||!data.success){
        content.innerHTML='<div class="gradNotice"><p>'+escapeHtml(data&&data.message||'Unable to load the alumni register.')+'</p><button type="button" onclick="openGraduatedGakusei()">TRY AGAIN</button></div>';
        return;
      }
      renderGraduatedGakusei(data);
    }

    function closeGraduatedGakusei(){
      const modal=$('graduatedModal');
      if(!modal||modal.classList.contains('hidden'))return;
      graduatedLoadToken++;
      modal.classList.add('hidden');
      const button=$('generalMenuButton');
      if(button&&button.offsetParent)button.focus({preventScroll:true});
    }

    document.addEventListener('keydown',event=>{
      if(event.key==='Escape')closeGraduatedGakusei();
    });
    $('graduatedModal').addEventListener('mousedown',event=>{
      if(event.target===event.currentTarget)closeGraduatedGakusei();
    });

    /* The English word used for a gelombang in titles and descriptions. The data
       rows keep the sheet's own wording ("Gel. 1"). */
    const GRAD_TERM={one:'cohort',many:'cohorts',title:'Cohort'};

    /* 1 -> "First Cohort", 11 -> "11th Cohort" */
    function gradWaveTitle(number){
      return gradOrdinal(number)+' '+GRAD_TERM.title;
    }

    function gradOrdinal(number){
      const words=['','First','Second','Third','Fourth','Fifth','Sixth','Seventh','Eighth','Ninth','Tenth'];
      const suffix=number%100>10&&number%100<14?'th':['th','st','nd','rd'][number%10]||'th';
      return words[number]||number+suffix;
    }

    /* 1 -> 一, 12 -> 十二, 23 -> 二十三 */
    function gradKanjiNumber(value){
      const digits=['','一','二','三','四','五','六','七','八','九'];
      const number=Number(value);
      if(!Number.isInteger(number)||number<1||number>99)return String(value);
      const tens=Math.floor(number/10);
      return (tens?(tens>1?digits[tens]:'')+'十':'')+digits[number%10];
    }

    /* "2025年9月13日" -> "13 September 2025"; other formats are left as they are */
    function gradLatinDate(value){
      const match=String(value||'').match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
      if(!match||Number(match[2])<1||Number(match[2])>12)return '';
      const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
      return Number(match[3])+' '+months[Number(match[2])-1]+' '+match[1];
    }

    function gradImage(urls,alt){
      const list=uniqueImageUrls(urls);
      if(!list.length)return '';
      return '<img src="'+escapeHtml(list[0])+'" data-next="'+escapeHtml(JSON.stringify(list.slice(1)))+'" alt="'+escapeHtml(alt||'')+'" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
    }

    function gradFace(row){
      return '<span class="gradFace"><b aria-hidden="true">'+escapeHtml((row.namaLatin||'?').trim().charAt(0)||'?')+'</b>'+gradImage(row.photoUrls,'')+'</span>';
    }

    /* photo + crest badge, as used in every register row */
    function gradPhotoCell(row,dormName){
      const crest=Array.isArray(row.crestUrls)?row.crestUrls:[];
      return '<span class="gradCellPhoto" role="cell">'+gradFace(row)+
        (crest.length?'<span class="gradCrest" title="'+escapeHtml(dormName)+'">'+gradImage(crest,dormName+' emblem')+'</span>':'')+'</span>';
    }

    function gradNameCell(row,withKanji){
      const kanji=withKanji&&row.namaKanji&&row.namaKanji!=='-'?' <span class="gradKanji" lang="ja">('+escapeHtml(row.namaKanji)+')</span>':'';
      return '<span class="gradCellName" role="cell"><button type="button" data-open-student="'+escapeHtml(row.nomorId)+'" title="Open Gakusei database">'+
        '<span>'+escapeHtml(row.namaLatin||'-')+'</span>'+kanji+'</button></span>';
    }

    /* one collapsible group: numeral, title, faces, count — collapsed by default */
    function gradGroupHtml(group){
      const rows=group.rows,preview=group.preview||rows.slice(0,5);
      return '<details class="gradWave '+(group.className||'')+'">'+
        '<summary class="gradWaveHead">'+
          '<span class="gradWaveNo" aria-hidden="true">'+escapeHtml(group.number||'–')+'</span>'+
          '<span class="gradWaveName"><strong>'+yearHtml(group.title)+'</strong>'+
            '<span>'+(group.kanji?'<em lang="ja">'+group.kanji+'</em>':'')+(group.info||'')+'</span></span>'+
          '<span class="gradStack" aria-hidden="true">'+preview.map(row=>'<span class="'+gpDormClass(row.dormCode||row.asrama)+'">'+gradFace(row)+'</span>').join('')+
            (rows.length>preview.length?'<span class="gradMore">+'+(rows.length-preview.length)+'</span>':'')+'</span>'+
          '<span class="gradCount"><b>'+rows.length+'</b> '+(rows.length===1?group.unit:group.unit+'s')+'</span>'+
          '<span class="gradChevron" aria-hidden="true"></span>'+
        '</summary>'+
        '<div class="gradTable '+(group.tableClass||'')+'" role="table" aria-label="'+escapeHtml(group.title)+'">'+
          '<div class="gradRow gradRowHead" role="row">'+group.head+'</div>'+
          rows.map((row,index)=>'<div class="gradRow '+gpDormClass(row.dormCode||row.asrama)+'" role="row">'+group.row(row,index)+'</div>').join('')+
        '</div>'+
      '</details>';
    }

    /* Drive sometimes refuses a thumbnail: try the next address, then fall back
       to the student's initial (photo) or no badge (crest). */
    function bindGradImages(content){
      content.querySelectorAll('img[data-next]').forEach(image=>{
        let next=[];
        try{next=JSON.parse(image.dataset.next)}catch(error){}
        image.addEventListener('error',()=>{
          if(next.length){image.src=next.shift();return}
          const crest=image.closest('.gradCrest,.gradDormCrest');
          if(crest)crest.classList.add('is-empty');
          image.remove();
        });
      });
    }

    function renderGraduatedGakusei(data){
      const content=$('graduatedContent');
      const waves=Array.isArray(data.waves)?data.waves:[];
      text('graduatedModalSub',[SiteText.get('graduated.text'),'Updated: '].filter(Boolean).join(' • ')+(data.generatedAt||'-'));
      if(!waves.length){
        content.innerHTML='<div class="gradNotice"><p>No graduated Gakusei were found.</p></div>';
        return;
      }

      const dorms=new Map();
      waves.forEach(wave=>wave.rows.forEach(row=>{
        const key=row.dormCode||'-';
        if(!dorms.has(key))dorms.set(key,{row,count:0});
        dorms.get(key).count++;
      }));
      const order=['KSI','TSY','YMY'];
      const dormList=Array.from(dorms.entries()).sort((a,b)=>(order.indexOf(a[0])+9)%9-(order.indexOf(b[0])+9)%9);

      let html=
        '<div class="gradOverview">'+
          '<div class="gradTotal"><strong>'+Number(data.total||0)+'</strong><span>Graduates<br>in '+waves.length+' '+(waves.length===1?GRAD_TERM.one:GRAD_TERM.many)+'</span></div>'+
          dormList.map(([code,item])=>
            '<div class="gradDorm '+gpDormClass(code)+'">'+
              '<span class="gradDormCrest">'+gradImage(item.row.crestUrls,'')+'</span>'+
              '<div><strong>'+item.count+'</strong><span>'+escapeHtml(item.row.dormName||'Unassigned')+'</span></div>'+
            '</div>').join('')+
        '</div>'+
        '<div class="gradToolbar"><span>Open a '+GRAD_TERM.one+' to see its graduates</span><div>'+
          '<button type="button" data-recap-toggle="open">EXPAND ALL</button>'+
          '<button type="button" data-recap-toggle="close">COLLAPSE ALL</button>'+
        '</div></div>'+
        '<div class="gradWaves">';

      waves.forEach(wave=>{
        const rows=wave.rows;
        const dates=Array.from(new Set(rows.map(row=>row.graduationDate).filter(Boolean)));
        const title=wave.number?gradWaveTitle(wave.number):wave.label;
        html+=gradGroupHtml({
          number:wave.number,title,rows,unit:'graduate',
          kanji:wave.number?'第'+gradKanjiNumber(wave.number)+'期生':'',
          info:dates.length===1?'<i>'+escapeHtml(gradLatinDate(dates[0])||dates[0])+'</i>':'',
          head:'<span role="columnheader">Gelombang</span><span role="columnheader" class="gradGakuseiHead">Gakusei</span><span role="columnheader">Gakusei ID</span><span role="columnheader">Graduation Date</span>',
          row:row=>{
            const latinDate=gradLatinDate(row.graduationDate);
            const waveMatch=row.waveLabel.match(/^(.*?)\s*(\d+)$/);
            return '<span class="gradCellWave" role="cell">'+(waveMatch?escapeHtml(waveMatch[1])+' <b>'+escapeHtml(waveMatch[2])+'</b>':escapeHtml(row.waveLabel||'-'))+'</span>'+
              gradPhotoCell(row,row.dormName)+
              gradNameCell(row,true)+
              '<span class="gradCellId" role="cell">'+escapeHtml(row.nomorId)+'</span>'+
              '<span class="gradCellDate" role="cell"><b>'+escapeHtml(latinDate||row.graduationDate||'-')+'</b>'+(latinDate?'<em lang="ja">'+escapeHtml(row.graduationDate)+'</em>':'')+'</span>';
          }
        });
      });
      content.innerHTML=html+'</div>';
      bindGradImages(content);
    }

    /* =====================================================
       V168 — Promotion Recap has the register look (desktop).
       V171 — phones show the two registers together on one screen; a group
       opens as a full list.
       ===================================================== */
    const PhoneRegisters=(()=>{
      const FRESH_MS=60000;
      const state={
        promotion:{status:'idle',at:0,data:null,message:'',sheet:''},
        graduated:{status:'idle',at:0,data:null,message:''}
      };
      const box={promotion:'apRegPromotion',graduated:'apRegGraduated'};
      const title={get promotion(){return escapeHtml(SiteText.get('promotion.phoneTitle'))},get graduated(){return escapeHtml(SiteText.get('graduated.title'))}};
      const kanji={promotion:'進級',graduated:'卒業'};
      const people=(count,word)=>count+' '+word+(count===1?'':'s');
      const numberOf=label=>{const match=String(label).match(/^(\d+)\s*NENSEI$/i);return match?Number(match[1]):0};
      const nameOf=label=>numberOf(label)?gakuseiYear(label):phoneTitle(label);
      const kindOf=row=>gradeClass(row.gradeStatus)||'unspecified';

      const head=(key,side)=>'<div class="apCardHead"><h2>'+title[key]+'</h2>'+(side||'<b lang="ja" aria-hidden="true">'+kanji[key]+'</b>')+'</div>';
      function frame(key){
        const s=state[key];
        if(s.data)return '';
        return head(key)+(s.status==='error'?PhoneApp.notice(s.message,'PhoneRegisters.load(\''+key+'\')'):PhoneApp.skeleton(key==='graduated'?'pair':'tiles',key==='graduated'?4:8));
      }
      const foot=buttons=>'<div class="apFoot">'+buttons.filter(Boolean).join('')+'</div>';

      function draw(key){
        const element=$(box[key]),blank=frame(key);
        if(blank){PhoneApp.put(element,blank);return}
        PhoneApp.put(element,({promotion:promotionHtml,graduated:graduatedHtml})[key](state[key]));
      }

      /* ---------- Promotion ---------- */
      function promotionGroups(){
        const map=new Map();
        (state.promotion.data.rows||[]).forEach(row=>{
          const label=String(row&&row.nenseiLabel||'').trim()||'UNSPECIFIED NENSEI';
          if(!map.has(label))map.set(label,[]);
          map.get(label).push(row);
        });
        return Array.from(map,([label,rows])=>({label,rows})).sort((a,b)=>(numberOf(a.label)||999)-(numberOf(b.label)||999)||a.label.localeCompare(b.label));
      }
      function promotionHtml(s){
        const single=promotionPublishedCatalog.length<2;
        const sheetName='<span>'+escapeHtml(phoneTitle(s.sheet))+'</span>';
        const top=head('promotion',single?'<span class="asOnly">'+escapeHtml(phoneTitle(s.sheet))+'</span>':'<button type="button" class="apLink asPick" aria-haspopup="dialog" onclick="PhoneRegisters.semesters()">'+sheetName+'</button>');
        if(s.status==='switching')return top+PhoneApp.skeleton('tiles',8);
        const sum=s.data.summary||{},total=Number(sum.total||0),groups=promotionGroups();
        const kinds=[['promoted','is-good'],['retained','is-warn'],['unspecified','']];
        return top+
          '<div class="apSplit" aria-hidden="true">'+kinds.map(([key,tone])=>Number(sum[key]||0)?'<i class="'+tone+'" style="width:'+(Number(sum[key])/Math.max(1,total)*100).toFixed(2)+'%"></i>':'').join('')+'</div>'+
          '<p class="apKinds">'+kinds.map(([key,tone])=>'<span class="'+tone+'"><b>'+Number(sum[key]||0)+'</b> '+key+'</span>').join('')+'</p>'+
          (groups.length?'<div class="apYears">'+groups.map((item,index)=>'<button type="button" aria-label="'+escapeHtml(nameOf(item.label))+', '+people(item.rows.length,'student')+'" onclick="PhoneRegisters.open(\'promotion\','+index+')"><b lang="ja">'+(numberOf(item.label)?numberOf(item.label)+'<i>年生</i>':'–')+'</b><span>'+item.rows.length+'</span></button>').join('')+
            '<button type="button" class="is-all" onclick="PhoneRegisters.open(\'promotion\',-1)">All</button></div>'+
            foot(['<button type="button" class="apLink" onclick="openPromotionDocumentReview()">View full detail</button>'])
          :'<p class="apEmpty">No student promotion record was found for this semester.</p>');
      }
      function semesters(){
        PhoneApp.sheet('Published semesters',promotionPublishedCatalog.slice().sort((a,b)=>Number(b.semesterNumber)-Number(a.semesterNumber)).map(item=>({
          value:item.sheetName,label:phoneTitle(item.sheetName),on:item.sheetName===state.promotion.sheet,
          note:phoneCase('Published • '+AcademicPublicationControl.publicationReason(Number(item.semesterNumber),promotionCatalogLatestNumber))
        })),sheet=>{state.promotion.sheet=sheet;state.promotion.status='switching';draw('promotion');loadPromotion(sheet)});
      }

      /* ---------- Graduated ---------- */
      const waves=()=>state.graduated.data&&Array.isArray(state.graduated.data.waves)?state.graduated.data.waves:[];
      const waveName=wave=>Number(wave.number)?gradWaveTitle(Number(wave.number)):wave.label;
      function waveDate(wave){
        const dates=Array.from(new Set(wave.rows.map(row=>row.graduationDate).filter(Boolean)));
        return dates.length===1?gradLatinDate(dates[0])||dates[0]:'';
      }
      function graduatedHtml(s){
        const list=waves();
        if(!list.length)return head('graduated')+'<p class="apEmpty">No graduated Gakusei were found.</p>';
        return head('graduated')+
          '<p class="apFactsLine">'+Number(s.data.total||0)+' alumni in '+list.length+' '+(list.length===1?GRAD_TERM.one:GRAD_TERM.many)+'</p>'+
          '<div class="apWaves">'+list.map((wave,index)=>'<button type="button" onclick="PhoneRegisters.open(\'graduated\','+index+')"><span><strong>'+escapeHtml(waveName(wave))+'</strong><em>'+escapeHtml(waveDate(wave)||people(wave.rows.length,'graduate'))+'</em></span><b>'+wave.rows.length+'</b></button>').join('')+'</div>'+
          foot(['<button type="button" class="apLink" onclick="PhoneRegisters.open(\'graduated\',-1)">Show all alumni</button>']);
      }

      /* ---------- a group as a full list ---------- */
      function open(key,index){
        const groups=key==='promotion'?promotionGroups():waves().map(wave=>({label:waveName(wave),rows:wave.rows,wave}));
        const group=index<0?{label:'',rows:[].concat(...groups.map(item=>item.rows))}:groups[index];
        if(!group)return;
        const all=index<0;
        const name=all?(key==='graduated'?'All alumni':'All students'):key==='graduated'?group.label:nameOf(group.label);
        const jp=all?'':key==='graduated'?(Number(group.wave.number)?'第'+gradKanjiNumber(Number(group.wave.number))+'期生':''):'';
        const detail=key==='promotion'?phoneTitle(state.promotion.sheet):key==='graduated'&&!all?waveDate(group.wave):'';
        const filters=(key==='promotion'
            ?[['Promoted',row=>kindOf(row)==='promoted'],['Retained',row=>kindOf(row)==='retained'],['Unspecified',row=>kindOf(row)==='unspecified']]
            :[['Kōsei',row=>PhoneApp.houseOf(row)==='kosei'],['Tsukiyomi',row=>PhoneApp.houseOf(row)==='tsukiyomi'],['Yamiyo',row=>PhoneApp.houseOf(row)==='yamiyo']]).filter(([,test])=>group.rows.some(test));
        const line=row=>{
          if(key==='graduated')return{line:[row.nomorId],right:escapeHtml(PhoneApp.known(row.waveLabel))};
          const kind=kindOf(row),note=[PhoneApp.known(row.rankingResult)&&phoneCase(row.rankingResult),PhoneApp.known(row.remarks)].filter(Boolean).map(value=>'<i>'+escapeHtml(value)+'</i>').join('');
          return{line:[row.nomorId],note,right:escapeHtml(phoneCase(PhoneApp.known(row.gradeStatus)||'Unspecified')),tone:{promoted:'is-good',retained:'is-warn'}[kind]||'is-quiet'};
        };
        let filter=0;
        PhoneApp.page({title:name,sub:(jp?'<b lang="ja">'+escapeHtml(jp)+'</b>':'')+'<span>'+[people(group.rows.length,key==='graduated'?'graduate':'student'),detail].filter(Boolean).map(escapeHtml).join(' · ')+'</span>',
          html:(filters.length>1?'<div class="apChips"></div>':'')+'<div class="apListBox"></div>',
          mount:body=>{
            const chips=body.querySelector('.apChips'),items=[['All',()=>true]].concat(filters);
            const paint=()=>{
              if(chips)chips.innerHTML=items.map(([label,test],position)=>'<button type="button" aria-pressed="'+(position===filter)+'" class="'+(position===filter?'is-on':'')+'" data-filter="'+position+'">'+label+' <i>'+group.rows.filter(test).length+'</i></button>').join('');
              const list=body.querySelector('.apListBox');
              list.innerHTML=group.rows.length?PhoneApp.list(group.rows.filter(items[filter][1]),line):'<p class="apEmpty">No record was found.</p>';
              bindGradImages(list);
            };
            if(chips)chips.addEventListener('click',event=>{const button=event.target.closest('[data-filter]');if(button){filter=Number(button.dataset.filter);paint()}});
            paint();
          }});
      }

      /* ---------- loading ---------- */
      function settle(key,data,message){
        const s=state[key];
        if(data){s.data=data;s.status='ready';s.at=Date.now()}
        else if(!s.data||s.status==='switching'){s.data=null;s.status='error';s.message=message||'Unable to load.'}
        else s.status='ready';
        draw(key);
      }
      const messageOf=error=>String(error&&error.message||error||'Unable to load.');
      async function loadPromotion(sheet){
        const token=++promotionLoadToken,s=state.promotion;
        try{
          if(!sheet){
            const published=await getPublishedPromotionCatalog();
            if(token!==promotionLoadToken)return;
            if(!published.length){s.data=null;promotionData=null;settle('promotion',null,'No published semester yet. An Administrator must publish an Academic Record semester before its promotion result can be accessed.');return}
            sheet=published.some(item=>item.sheetName===s.sheet)?s.sheet:published[published.length-1].sheetName;
          }
          const item=publishedPromotionCatalogItem(sheet);
          const data=item?await GakuseiDataService.getPromotionRecap(item.sheetName):null;
          if(token!==promotionLoadToken)return;
          /* the publication state is checked again before the result is shown */
          const allowed=item&&AcademicPublicationControl.isPublished(Number(item.semesterNumber),promotionCatalogLatestNumber);
          s.sheet=sheet;
          if(!allowed){s.data=null;promotionData=null;settle('promotion',null,'This semester is not published.');return}
          const ok=data&&data.success;
          promotionData=ok?data:null;
          settle('promotion',ok?data:null,data&&data.message);
        }catch(error){if(token===promotionLoadToken)settle('promotion',null,messageOf(error))}
      }
      async function loadGraduated(){
        const data=await GakuseiDataService.getGraduatedGakusei().catch(error=>({message:messageOf(error)}));
        settle('graduated',data&&data.success?data:null,data&&data.message||'Unable to load the alumni register.');
      }
      function load(key){
        const s=state[key];
        if(s.status==='loading'||s.status==='switching')return;
        s.status='loading';
        draw(key);
        ({promotion:()=>loadPromotion(''),graduated:loadGraduated})[key]();
      }
      function show(section){
        /* the register that was asked for is requested first */
        const order=[section].concat(Object.keys(box)).filter((key,index,list)=>key&&box[key]&&list.indexOf(key)===index);
        order.forEach(key=>{if(!state[key].data||Date.now()-state[key].at>FRESH_MS)load(key);else draw(key)});
        /* and stands first on the screen */
        const first=$(box[order[0]]);
        order.slice(1).reduce((before,key)=>{before.after($(box[key]));return $(box[key])},first);
        first.parentElement.querySelector('.apBar').after(first);
      }
      const rows=()=>[].concat(state.promotion.data?state.promotion.data.rows||[]:[],...waves().map(wave=>wave.rows));
      return{show,load,open,semesters,rows};
    })();
    window.PhoneRegisters=PhoneRegisters;

    /* =====================================================
       V176 — SEE ALL GAKUSEI
       Every current student, by house and by year. Phones open it as a page
       whose lists are swiped sideways; the desktop home shows four plates
       above the ranking and opens the list underneath. Rows come from
       PENDATAAN GAKUSEI + CUTI.
       ===================================================== */
    const ROSTER_HOUSES=[['kosei','Kōsei'],['tsukiyomi','Tsukiyomi'],['yamiyo','Yamiyo']];
    const rosterCount=(count,word)=>count+' '+word+(count===1?'':'s');
    const rosterYear=level=>level?'<span class="jpYear" lang="ja">'+level+'年生</span>':'Year not set';

    /* ---------- copy: what (username, name, ID, or several on one line) and how ---------- */
    const GakuseiCopy=(()=>{
      const KEY='mahoutokoroCopyChoice';
      const FIELDS={username:['Username','username'],name:['Name','name'],id:['Gakusei ID','ID']};
      const LAYOUTS={down:'One per line',side:'Side by side'};
      const JOINS={dash:['Dash',' - '],bar:['Bar',' | '],space:['Space',' ']};
      /* fields keep the order in which they were tapped */
      const choice={fields:['username'],kanji:true,join:'dash',layout:'down'};
      try{
        const saved=JSON.parse(localStorage.getItem(KEY)||'{}');
        const fields=[].concat(saved.fields||saved.field||[]).filter((key,index,all)=>FIELDS[key]&&all.indexOf(key)===index);
        if(fields.length)choice.fields=fields;
        if(LAYOUTS[saved.layout])choice.layout=saved.layout;
        if(JOINS[saved.join])choice.join=saved.join;
        if(saved.kanji===false)choice.kanji=false;
      }catch(error){}

      const known=value=>PhoneApp.known(value);
      function valueOf(row,field){
        if(field==='id')return known(row.nomorId);
        if(field==='username')return known(row.usernameX);
        const latin=known(row.namaLatin),kanji=known(row.namaKanji);
        return latin&&kanji&&choice.kanji?latin+' ('+kanji+')':latin||kanji;
      }
      const several=()=>choice.fields.length>1;
      const lineOf=(row,fields)=>fields.map(field=>valueOf(row,field)).filter(Boolean).join(JOINS[choice.join][1]);
      const valuesOf=(rows,fields)=>rows.map(row=>lineOf(row,fields||choice.fields)).filter(Boolean);
      /* a combination is always one line per student; usernames side by side stay ready to paste as mentions */
      const separator=()=>several()||choice.layout==='down'?'\n':choice.fields[0]==='username'?' ':', ';
      const compose=rows=>valuesOf(rows).join(separator());
      const words=count=>several()?choice.fields.map(field=>FIELDS[field][1]).join(' + '):FIELDS[choice.fields[0]][1]+(count===1?'':'s');
      /* picked: null for the whole list, else how many students are ticked */
      function label(picked){
        if(!choice.fields.length)return'Choose what to copy';
        return'Copy '+(picked==null?'all':picked)+(several()?': ':' ')+words(picked);
      }

      async function write(value){
        try{
          if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value);return true}
        }catch(error){}
        const source=document.activeElement,area=document.createElement('textarea');
        area.value=value;
        area.readOnly=true;
        area.setAttribute('aria-hidden','true');
        area.style.cssText='position:fixed!important;left:0!important;top:0!important;width:1px!important;height:1px!important;padding:0!important;border:0!important;opacity:0!important;font-size:16px!important';
        document.body.appendChild(area);
        area.select();
        area.setSelectionRange(0,value.length);
        let done=false;
        try{done=document.execCommand('copy')}catch(error){}
        area.remove();
        if(source&&source.focus)source.focus({preventScroll:true});
        return done;
      }

      const option=(role,kind,key,on,inner,look)=>'<button type="button" role="'+role+'" aria-checked="'+on+'" data-copy-'+kind+'="'+key+'"'+(look?' class="'+look+'"':'')+'>'+inner+'</button>';
      function optionsHtml(rows){
        const values=choice.fields.length?valuesOf(rows):[],shown=values.slice(0,separator()==='\n'?3:6);
        const field=([key,[name]])=>{
          const place=choice.fields.indexOf(key),on=place>=0;
          return option('checkbox','field',key,on,'<strong>'+name+'</strong><em>'+escapeHtml(valuesOf(rows,[key])[0]||'None')+'</em>'+(on&&several()?'<b class="cpNo">'+(place+1)+'</b>':''),on&&several()?'has-no':'')+
            (key==='name'&&on?option('switch','kanji','1',choice.kanji,'<strong>Include kanji</strong><span class="cpToggle" aria-hidden="true"></span>','cpKanji'):'');
        };
        return '<div class="cpOptions"><h3>What to copy</h3><p class="cpHint">Tick more than one to put them on one line, in the order you tick them.</p><div class="cpPick" role="group" aria-label="What to copy">'+
          Object.entries(FIELDS).map(field).join('')+'</div>'+
          (several()
            ?'<h3>Between them</h3><div class="cpPick is-layout is-join" role="radiogroup" aria-label="Between them">'+Object.entries(JOINS).map(([key,[name,sign]])=>option('radio','join',key,key===choice.join,'<strong>'+name+(sign.trim()?' <s>'+sign.trim()+'</s>':'')+'</strong>')).join('')+'</div>'
            :'<h3>Layout</h3><div class="cpPick is-layout" role="radiogroup" aria-label="Layout">'+Object.entries(LAYOUTS).map(([key,name])=>option('radio','layout',key,key===choice.layout,'<i class="is-'+key+'" aria-hidden="true"><s></s><s></s><s></s></i><strong>'+name+'</strong>')).join('')+'</div>')+
          '<h3>Preview</h3><p class="cpPreview is-'+(separator()==='\n'?'down':'side')+'">'+(shown.length?escapeHtml(shown.join(separator())+(values.length>shown.length?separator()+'…':'')):choice.fields.length?'Nothing to copy yet.':'Tick at least one item above.')+'</p></div>';
      }
      const KINDS=['field','kanji','join','layout'];
      const OPTION=KINDS.map(kind=>'[data-copy-'+kind+']').join(',');
      /* a tap on an option; true when something changed */
      function pick(target){
        const button=target.closest(OPTION);
        if(!button)return false;
        const {copyField,copyKanji,copyJoin,copyLayout}=button.dataset;
        if(copyField){
          if(choice.fields.includes(copyField))choice.fields=choice.fields.filter(key=>key!==copyField);
          else choice.fields=choice.fields.concat(copyField);
        }
        if(copyKanji)choice.kanji=!choice.kanji;
        if(copyJoin)choice.join=copyJoin;
        if(copyLayout)choice.layout=copyLayout;
        if(choice.fields.length)try{localStorage.setItem(KEY,JSON.stringify(choice))}catch(error){}
        return true;
      }
      /* redraw the options and keep the keyboard on the button that was used */
      function redraw(box,rows,target){
        const button=target.closest(OPTION),kind=KINDS.find(name=>button.hasAttribute('data-copy-'+name));
        const again='[data-copy-'+kind+'="'+button.getAttribute('data-copy-'+kind)+'"]';
        box.innerHTML=optionsHtml(rows);
        box.querySelector(again).focus({preventScroll:true});
      }

      /* the button with its arrow; getRows() is asked at the moment of copying */
      /* ticks: the chooser below; as soon as someone is ticked, only those are copied instead of the list */
      function attach(bar,getList,theme,ticks){
        const picking=()=>Boolean(ticks&&ticks.on()&&ticks.chosen().length),getRows=()=>picking()?ticks.chosen():getList();
        const name=()=>label(picking()?getRows().length:null);
        const empty=()=>!choice.fields.length||!valuesOf(getRows()).length;
        bar.classList.add('cpBar');
        bar.innerHTML='<button type="button" class="cpGo"><i aria-hidden="true"></i><span aria-live="polite"></span></button>'+
          '<button type="button" class="cpMore" aria-haspopup="dialog" aria-expanded="false" aria-label="Choose what to copy and the layout"></button>'+
          '<div class="cpMenu" role="dialog" aria-label="Copy options" hidden></div>';
        const go=bar.querySelector('.cpGo'),more=bar.querySelector('.cpMore'),menu=bar.querySelector('.cpMenu'),say=go.querySelector('span');
        let timer=0;
        function paint(){
          clearTimeout(timer);
          bar.classList.remove('is-done');
          say.textContent=name();
          go.disabled=empty();
          if(!menu.hidden)menu.innerHTML=optionsHtml(getRows());
        }
        async function copy(){
          if(empty())return;
          const rows=getRows(),count=valuesOf(rows).length,missing=rows.length-count;
          const done=await write(compose(rows));
          clearTimeout(timer);
          bar.classList.toggle('is-done',done);
          say.textContent=done?(several()?rosterCount(count,'student'):count+' '+words(count))+' copied'+(missing?' ('+missing+' without)':''):'Copying is blocked here';
          timer=setTimeout(paint,2600);
        }
        function shut(){
          if(menu.hidden)return;
          menu.hidden=true;
          more.setAttribute('aria-expanded','false');
          document.removeEventListener('pointerdown',outside,true);
        }
        const outside=event=>{if(!bar.contains(event.target)||go.contains(event.target))shut()};
        function sheet(){
          const element=document.createElement('div');
          element.className='apSheet cpSheet'+(theme&&theme()?' dorm-'+theme():'');
          element.tabIndex=-1;
          element.setAttribute('role','dialog');
          element.setAttribute('aria-modal','true');
          element.setAttribute('aria-label','Copy options');
          element.innerHTML='<div class="apSheetBox"><h2>Copy options</h2><div class="cpHold">'+optionsHtml(getRows())+'</div><button type="button" class="apButton is-gold">'+name()+'</button></div>';
          const button=element.querySelector('.apButton'),hold=element.querySelector('.cpHold');
          button.disabled=go.disabled;
          element.addEventListener('click',event=>{
            if(button.contains(event.target)){PhoneApp.closePage();copy();return}
            if(pick(event.target)){redraw(hold,getRows(),event.target);paint();button.textContent=name();button.disabled=go.disabled;return}
            if(!event.target.closest('.apSheetBox'))PhoneApp.closePage();
          });
          PhoneApp.layer(element);
        }
        go.addEventListener('click',copy);
        more.addEventListener('click',()=>{
          if(PhoneApp.isPhone()){sheet();return}
          if(!menu.hidden){shut();return}
          menu.innerHTML=optionsHtml(getRows());
          menu.hidden=false;
          more.setAttribute('aria-expanded','true');
          document.addEventListener('pointerdown',outside,true);
        });
        menu.addEventListener('click',event=>{if(pick(event.target)){paint();redraw(menu,getRows(),event.target)}});
        bar.addEventListener('keydown',event=>{if(event.key==='Escape'&&!menu.hidden){event.stopPropagation();shut();more.focus()}});
        paint();
        return{paint,shut};
      }
      return{attach,compose,valuesOf,choice};
    })();

    /* ---------- copy: ticking students one by one ----------
       root holds the rows; the ticks stay while other lists are opened.
       Buttons inside root: data-choose="mode" | "all" | "none". */
    function GakuseiTicks(root,getList,changed){
      const ids=new Set();
      let on=false;
      const key=row=>String(row.nomorId||'');
      const rowsOf=()=>getList().filter(key);
      const chosen=()=>GakuseiRoster.rows().filter(row=>ids.has(key(row)));
      const whole=()=>{const list=rowsOf();return list.length>0&&list.every(row=>ids.has(key(row)))};
      function paint(){
        root.classList.toggle('is-picking',on);
        root.querySelectorAll('[data-open-student]').forEach(button=>{
          const row=button.closest('li'),ticked=on&&ids.has(button.dataset.openStudent);
          if(!row)return;
          row.classList.toggle('is-picked',ticked);
          if(button.title)button.title=on?'Select':'Open Gakusei database';
          if(on){button.setAttribute('role','checkbox');button.setAttribute('aria-checked',String(ticked))}
          else{button.removeAttribute('role');button.removeAttribute('aria-checked')}
        });
        root.querySelectorAll('[data-choose=mode]').forEach(button=>{button.textContent=on?'Done':'Select';button.setAttribute('aria-pressed',String(on))});
        const line=root.querySelector('.cpChosen'),count=chosen().length,total=rowsOf().length;
        if(!line)return;
        line.hidden=!on;
        line.innerHTML=on?'<span aria-live="polite"><b>'+count+'</b> selected</span>'+(count?'<button type="button" data-choose="none">Clear</button>':'')+
          (total?'<button type="button" class="is-all" data-choose="all">'+(whole()?'Unselect these ':'Select all ')+total+'</button>':''):'';
      }
      const update=()=>{paint();changed()};
      function reset(){on=false;ids.clear();paint()}
      /* first in line, so that a tap ticks the student instead of opening the record */
      root.addEventListener('click',event=>{
        const target=event.target.closest?event.target:null,button=target&&target.closest('[data-choose]');
        if(button){
          const what=button.dataset.choose;
          event.preventDefault();event.stopPropagation();
          if(what==='mode'){on=!on;ids.clear()}
          else if(what==='none')ids.clear();
          else{const all=whole();rowsOf().forEach(row=>all?ids.delete(key(row)):ids.add(key(row)))}
          update();
          if(what!=='mode'){const again=root.querySelector('.cpChosen [data-choose='+what+']')||root.querySelector('.cpChosen button');if(again)again.focus({preventScroll:true})}
          return;
        }
        const row=on&&target?target.closest('li'):null,open=row&&row.querySelector('[data-open-student]');
        if(!open)return;
        event.preventDefault();event.stopPropagation();
        const id=open.dataset.openStudent;
        if(ids.has(id))ids.delete(id);else ids.add(id);
        update();
      },true);
      return{on:()=>on,chosen,paint,reset};
    }

    const GakuseiRoster=(()=>{
      const FRESH_MS=60000;
      let rows=null,at=0,pending=null,failure='';

      function load(){
        if(pending)return pending;
        if(rows&&Date.now()-at<FRESH_MS)return Promise.resolve(true);
        pending=GakuseiDataService.getCurrentNenseiRecap().catch(error=>({message:String(error&&error.message||error)})).then(data=>{
          pending=null;
          if(data&&data.success){rows=data.rows||[];at=Date.now();failure='';return true}
          console.warn('[Mahoutokoro Roster]',data&&data.message);
          failure='The student list could not be loaded. Please try again.';
          return false;
        });
        return pending;
      }
      const houseOf=row=>PhoneApp.houseOf(row);
      const of=house=>(rows||[]).filter(row=>house==='all'||houseOf(row)===house);
      const levels=list=>Array.from(new Set(list.map(row=>Number(row.nensei)||0))).sort((a,b)=>(a||99)-(b||99));
      const byYear=list=>levels(list).map(level=>({level,rows:list.filter(row=>(Number(row.nensei)||0)===level)}));
      const onLeave=row=>row.statusCode==='ON_LEAVE';
      const statusOf=row=>phoneCase(row.statusLabel||'Active');
      function facts(list){
        const away=list.filter(onLeave).length;
        return{total:list.length,active:list.length-away,away};
      }

      /* ---------- desktop home: four plates and the list under them ---------- */
      const PLATES=[['all','All Gakusei']].concat(ROSTER_HOUSES);
      let open='',year=-1,copyBar=null,settle=0,ticks=null;

      function faces(house){
        const pool=of(house).filter(row=>row.photoUrls&&row.photoUrls.length);
        if(house!=='all')return pool.slice(0,5);
        const groups=ROSTER_HOUSES.map(([key])=>pool.filter(row=>houseOf(row)===key));
        return [0,1].flatMap(index=>groups.map(group=>group[index])).filter(Boolean).slice(0,5);
      }
      const plateHtml=([house,label])=>{
        const list=of(house),shown=faces(house);
        return '<button type="button" class="rstPlate dorm-'+house+'" data-roster-house="'+house+'" aria-expanded="'+(house===open)+'" aria-controls="gakuseiRosterBook">'+
          (house==='all'?'<img class="rstSeal" src="https://drive.google.com/thumbnail?id=1cdbjaAkcEI3KodOgpCNbtEL-K5VQm7pK&sz=w400" alt="" decoding="async">':'')+
          '<span class="rstName">'+label+'</span>'+
          '<span class="rstCount"><b>'+list.length+'</b> '+(list.length===1?'student':'students')+'</span>'+
          '<span class="rstFoot"><span class="rstStack" aria-hidden="true">'+shown.map(row=>'<span class="dorm-'+houseOf(row)+'">'+gradFace(Object.assign({},row,{photoUrls:PhoneApp.sized(row.photoUrls,120)}))+'</span>').join('')+
            (list.length>shown.length?'<span class="rstMore">+'+(list.length-shown.length)+'</span>':'')+'</span><i class="rstArrow" aria-hidden="true"></i></span></button>';
      };

      const nameButton=row=>{
        const kanji=PhoneApp.known(row.namaKanji);
        return '<button type="button" class="rstWho" data-open-student="'+escapeHtml(row.nomorId)+'" title="Open Gakusei database"><span>'+escapeHtml(row.namaLatin||'-')+'</span>'+(kanji?' <b lang="ja">('+escapeHtml(kanji)+')</b>':'')+'</button>';
      };
      function rowHtml(row){
        const user=PhoneApp.known(row.usernameX),crest=row.crestUrls||[];
        return '<li class="rstRow dorm-'+houseOf(row)+'">'+
          '<span class="rstPhoto">'+gradFace(row)+(crest.length?'<span class="gradCrest" title="'+escapeHtml(row.asrama||'')+'">'+gradImage(crest,'')+'</span>':'')+'</span>'+
          '<span class="rstText">'+nameButton(row)+'<span class="rstLine"><span>'+escapeHtml(row.nomorId)+'</span>'+
            (user?row.usernameXLink?'<a href="'+escapeHtml(row.usernameXLink)+'" target="_blank" rel="noopener">'+escapeHtml(user)+'</a>':'<span>'+escapeHtml(user)+'</span>':'')+'</span></span>'+
          '<span class="rstStatus'+(onLeave(row)?' is-leave':'')+'">'+escapeHtml(statusOf(row))+'</span></li>';
      }
      const current=()=>open?of(open).filter(row=>year<0||(Number(row.nensei)||0)===year):[];

      function drawList(){
        const list=current(),box=$('gakuseiRosterList');
        const groups=byYear(list),single=groups.length<2;
        box.innerHTML=list.length?groups.map(group=>(single&&year>=0?'':'<h3 class="rstYear">'+rosterYear(group.level)+'<span>'+rosterCount(group.rows.length,'student')+'</span></h3>')+
          '<ol class="rstRows">'+group.rows.map(rowHtml).join('')+'</ol>').join(''):'<p class="rstEmpty">No current student was found.</p>';
        bindGradImages(box);
        box.scrollTop=0;
        ticks.paint();
        if(copyBar)copyBar.paint();
      }
      function drawBook(){
        const list=of(open),label=(PLATES.find(([key])=>key===open)||PLATES[0])[1];
        if(!levels(list).includes(year))year=-1;
        const tabs=[{level:-1,name:open==='all'?label:'All '+label,count:list.length}].concat(byYear(list).map(group=>({level:group.level,name:rosterYear(group.level),count:group.rows.length})));
        const book=$('gakuseiRosterBook');
        book.className='rstBook dorm-'+open+' is-open';
        book.innerHTML='<div class="rstBookIn"><div class="rstTools"><div class="rstTabs" role="group" aria-label="Year">'+tabs.map(tab=>'<button type="button" data-roster-year="'+tab.level+'" aria-pressed="'+(tab.level===year)+'">'+tab.name+' <i>'+tab.count+'</i></button>').join('')+'</div><div class="rstActs"><button type="button" class="rstSelect" data-choose="mode" aria-pressed="false">Select</button><div id="gakuseiRosterCopy"></div></div></div><div class="cpChosen" hidden></div>'+
          '<div id="gakuseiRosterList" class="rstList" tabindex="0" role="region" aria-label="'+escapeHtml(label)+' students"></div></div>';
        if(!ticks)ticks=GakuseiTicks(book,current,()=>{if(copyBar)copyBar.paint()});
        copyBar=GakuseiCopy.attach($('gakuseiRosterCopy'),current,null,ticks);
        drawList();
      }
      function markPlates(){
        document.querySelectorAll('#gakuseiRosterPlates [data-roster-house]').forEach(plate=>plate.setAttribute('aria-expanded',String(plate.dataset.rosterHouse===open)));
      }
      function choose(house){
        const book=$('gakuseiRosterBook'),was=open;
        open=house===open?'':house;
        year=-1;
        markPlates();
        clearTimeout(settle);
        if(open){
          book.hidden=false;
          if(!was){book.className='rstBook';void book.offsetHeight}
          drawBook();
          settle=setTimeout(()=>book.classList.add('is-settled'),was?0:420);
        }else{
          book.classList.remove('is-settled');
          void book.offsetHeight;
          book.classList.remove('is-open');
          copyBar=null;
          if(ticks)ticks.reset();
          settle=setTimeout(()=>{book.hidden=true;book.innerHTML=''},400);
        }
      }

      let drawn='';
      function drawHome(){
        const plates=$('gakuseiRosterPlates');
        if(!plates)return;
        if(!rows){
          if(failure)text('gakuseiRosterFacts','Student list unavailable.');
          if(failure)plates.innerHTML='<div class="rstNotice"><p>'+escapeHtml(failure)+'</p><button type="button" data-roster-retry>Try again</button></div>';
          return;
        }
        const signature=JSON.stringify(rows.map(row=>[row.nomorId,row.namaLatin,row.namaKanji,row.usernameX,row.nensei,row.statusCode,row.dormCode,row.photoUrls]));
        if(signature===drawn)return;
        drawn=signature;
        const sum=facts(rows);
        text('gakuseiRosterTotal',rosterCount(sum.total,'student').toUpperCase());
        text('gakuseiRosterFacts',sum.active+' active'+(sum.away?' • '+sum.away+' on leave':''));
        plates.innerHTML=PLATES.map(plateHtml).join('');
        bindGradImages(plates);
        /* a silent refresh keeps the open house, the year and the place in the list */
        if(open){const top=$('gakuseiRosterList').scrollTop;drawBook();$('gakuseiRosterBook').classList.add('is-settled');$('gakuseiRosterList').scrollTop=top}
      }
      /* called whenever the ranking on the home page has loaded or refreshed */
      async function refreshHome(){
        if(PhoneApp.isPhone()||currentStudentId)return;
        await load();
        if(!PhoneApp.isPhone())drawHome();
      }
      document.addEventListener('click',event=>{
        const target=event.target.closest?event.target:null;
        if(!target||!target.closest('#gakuseiRoster'))return;
        const plate=target.closest('[data-roster-house]'),tab=target.closest('[data-roster-year]');
        if(plate)choose(plate.dataset.rosterHouse);
        else if(tab){
          year=Number(tab.dataset.rosterYear);
          document.querySelectorAll('#gakuseiRoster [data-roster-year]').forEach(button=>button.setAttribute('aria-pressed',String(button===tab)));
          drawList();
        }else if(target.closest('[data-roster-retry]')){
          text('gakuseiRosterFacts','Loading the student list...');
          $('gakuseiRosterPlates').innerHTML='<i class="rstWait"></i>'.repeat(4);
          failure='';
          load().then(drawHome);
        }
      });
      window.matchMedia('(max-width: 768px)').addEventListener('change',()=>refreshHome());

      return{load,refreshHome,of,byYear,facts,onLeave,statusOf,rows:()=>rows||[],ready:()=>Boolean(rows),error:()=>failure,stamp:()=>at,expire:()=>{at=0}};
    })();

    /* ---------- phones: one page, lists side by side ---------- */
    const PhoneRoster=(()=>{
      let again=null;
      function tabsFor(house){
        const all={title:'All Gakusei',label:'All Gakusei',house:'',rows:GakuseiRoster.of('all')};
        if(house==='all')return[all].concat(ROSTER_HOUSES.map(([key,name])=>({title:name,label:'All '+name,house:key,rows:GakuseiRoster.of(key)})));
        const name=ROSTER_HOUSES.find(([key])=>key===house)[1],list=GakuseiRoster.of(house);
        return[all,{title:name,label:'All '+name,house,rows:list}].concat(GakuseiRoster.byYear(list).map(group=>({title:name,label:rosterYear(group.level),house,rows:group.rows,single:true})));
      }
      function rowHtml(row){
        const kanji=PhoneApp.known(row.namaKanji),away=GakuseiRoster.onLeave(row);
        return '<li><button type="button" class="apRow dorm-'+PhoneApp.houseOf(row)+'" data-open-student="'+escapeHtml(row.nomorId)+'">'+PhoneApp.photo(row,160)+
          '<span class="apWho"><strong>'+escapeHtml(row.namaLatin||'-')+(kanji?' <b lang="ja">('+escapeHtml(kanji)+')</b>':'')+'</strong>'+
          '<em>'+[row.nomorId,row.usernameX].map(PhoneApp.known).filter(Boolean).map(value=>'<i>'+escapeHtml(value)+'</i>').join('')+'</em></span>'+
          '<span class="apEnd '+(away?'is-warn':'is-good')+'">'+escapeHtml(GakuseiRoster.statusOf(row))+'</span></button></li>';
      }
      function panelHtml(tab){
        const sum=GakuseiRoster.facts(tab.rows),groups=GakuseiRoster.byYear(tab.rows);
        return '<p class="apFactsLine">'+rosterCount(sum.total,'student')+' · <span class="is-good">'+sum.active+' active</span>'+(sum.away?' · <span class="is-warn">'+sum.away+' on leave</span>':'')+'</p>'+
          (tab.rows.length?groups.map(group=>(tab.single?'':'<h2 class="rsYear">'+rosterYear(group.level)+'<span>'+group.rows.length+'</span></h2>')+'<ol class="apRows">'+group.rows.map(rowHtml).join('')+'</ol>').join(''):'<p class="apEmpty">No current student was found.</p>')+
          PhoneApp.credit;
      }

      function open(house){
        const element=PhoneApp.page({title:house==='all'?'All Gakusei':ROSTER_HOUSES.find(([key])=>key===house)[1],className:'apRoster'+(house==='all'?'':' dorm-'+house),
          html:'<div class="apChips" role="tablist" aria-label="Lists"></div><div class="rsTrack"></div><div class="rsDock"><div class="cpChosen" hidden></div><div class="rsCopy"></div></div>'});
        element.querySelector('.apBar').insertAdjacentHTML('beforeend','<button type="button" class="rsSelect" data-choose="mode" aria-pressed="false">Select</button>');
        const strip=element.querySelector('.apChips'),track=element.querySelector('.rsTrack'),heading=element.querySelector('.apBar h1');
        let tabs=[],at=house==='all'?0:1,wanted=-1,timer=0;
        const list=()=>tabs[at]?tabs[at].rows:[];
        const ticks=GakuseiTicks(element,list,()=>copy.paint());
        const copy=GakuseiCopy.attach(element.querySelector('.rsCopy'),list,()=>tabs[at]?tabs[at].house:'',ticks);

        function fill(index){
          const panel=track.children[index];
          if(!panel||panel.dataset.ready||!tabs[index])return;
          panel.dataset.ready='1';
          panel.innerHTML=panelHtml(tabs[index]);
          bindGradImages(panel);
        }
        function show(index){
          at=index;
          [index,index+1,index-1].forEach(fill);
          Array.from(strip.children).forEach((chip,position)=>{
            chip.classList.toggle('is-on',position===index);
            chip.setAttribute('aria-selected',String(position===index));
          });
          const chip=strip.children[index];
          if(chip)strip.scrollTo({left:chip.offsetLeft-(strip.clientWidth-chip.offsetWidth)/2,behavior:'smooth'});
          ROSTER_HOUSES.forEach(([key])=>element.classList.toggle('dorm-'+key,key===tabs[index].house));
          heading.textContent=tabs[index].title;
          ticks.paint();
          copy.paint();
        }
        const place=()=>{if(track.clientWidth)track.scrollLeft=at*track.clientWidth};
        function draw(){
          element.classList.toggle('is-waiting',!GakuseiRoster.ready());
          if(!GakuseiRoster.ready()){
            strip.innerHTML='';
            track.innerHTML='<div class="rsPanel">'+(GakuseiRoster.error()?PhoneApp.notice(GakuseiRoster.error(),'PhoneRoster.retry()'):PhoneApp.skeleton('rows',9))+'</div>';
            return;
          }
          tabs=tabsFor(house);
          at=Math.min(at,tabs.length-1);
          strip.innerHTML=tabs.map((tab,index)=>'<button type="button" role="tab" class="'+(tab.house?'dorm-'+tab.house:'')+'" data-tab="'+index+'">'+tab.label+' <i>'+tab.rows.length+'</i></button>').join('');
          track.innerHTML=tabs.map(()=>'<div class="rsPanel" role="tabpanel" data-keep-scroll></div>').join('');
          show(at);
          place();
        }
        async function refresh(){
          const before=GakuseiRoster.stamp();
          const ok=await GakuseiRoster.load();
          if(!element.isConnected)return;
          /* a list that is already on screen is only replaced when it was empty */
          if(!before||!ok&&!GakuseiRoster.ready())draw();
        }
        again=()=>{track.innerHTML='<div class="rsPanel">'+PhoneApp.skeleton('rows',9)+'</div>';refresh()};

        strip.addEventListener('click',event=>{
          const chip=event.target.closest('[data-tab]');
          if(!chip)return;
          const index=Number(chip.dataset.tab);
          if(index===at){track.children[index].scrollTo({top:0,behavior:'smooth'});return}
          const near=Math.abs(index-at)===1;
          wanted=index;
          show(index);
          track.scrollTo({left:index*track.clientWidth,behavior:near?'smooth':'instant'});
        });
        track.addEventListener('scroll',()=>{
          if(!track.clientWidth||!tabs.length)return;
          const index=Math.max(0,Math.min(tabs.length-1,Math.round(track.scrollLeft/track.clientWidth)));
          clearTimeout(timer);
          if(wanted>=0){
            if(index===wanted)wanted=-1;
            else timer=setTimeout(()=>{wanted=-1;if(index!==at)show(index)},160);
            return;
          }
          if(index!==at)show(index);
        },{passive:true});
        /* rotating the phone, or coming back from a record, keeps the same list */
        if(window.ResizeObserver)new ResizeObserver(()=>{if(wanted<0)place()}).observe(track);

        draw();
        refresh();
      }
      return{open,retry:()=>{if(again)again()}};
    })();
    window.PhoneRoster=PhoneRoster;
    window.GakuseiRoster=GakuseiRoster;

    /* Lists are sorted by house; take faces from each house in turn so the
       preview shows a mix, and prefer students who have a photo. */
    function recapPreviewFaces(rows){
      const houses=new Map();
      rows.slice().sort((a,b)=>Boolean((b.photoUrls||[]).length)-Boolean((a.photoUrls||[]).length)).forEach(row=>{
        const key=row.dormCode||row.asrama||'-';
        if(!houses.has(key))houses.set(key,[]);
        houses.get(key).push(row);
      });
      const queues=Array.from(houses.values()),picked=[];
      while(picked.length<Math.min(5,rows.length))queues.forEach(queue=>{if(queue.length&&picked.length<5)picked.push(queue.shift())});
      return picked;
    }

    function recapGroupHtml(label,rows,stats,options){
      const match=String(label).match(/^(\d+)\s*NENSEI$/i);
      const number=match?Number(match[1]):0;
      return gradGroupHtml(Object.assign({
        number,rows,unit:'student',
        title:number?gakuseiYear(label):label,
        info:stats.filter(item=>item[0]).map(item=>'<i class="'+item[2]+'">'+item[0]+' '+item[1]+'</i>').join(''),
        preview:recapPreviewFaces(rows)
      },options));
    }

    function promotionDesktopGroup(label,rows,promoted,retained){
      return recapGroupHtml(label,rows,[[promoted,'promoted','is-good'],[retained,'retained','is-warn'],[rows.length-promoted-retained,'unspecified','']],{
        tableClass:'gradTable--promotion',
        head:['No.','','Gakusei ID','House','Status','Ranking','Remarks'].map(label=>label?'<span role="columnheader">'+label+'</span>':'<span role="columnheader" class="gradGakuseiHead">Gakusei</span>').join(''),
        row:(row,index)=>
          '<span class="gradCellNo" role="cell">'+(index+1)+'</span>'+
          gradPhotoCell(row,row.asrama||'House')+
          gradNameCell(row,false)+
          '<span class="gradCellId" role="cell">'+escapeHtml(row.nomorId||'-')+'</span>'+
          '<span class="gradCellHouse" role="cell">'+escapeHtml(row.asrama||'-')+'</span>'+
          '<span class="gradCellGrade '+gradeClass(row.gradeStatus)+'" role="cell">'+escapeHtml(row.gradeStatus||'-')+'</span>'+
          '<span class="gradCellText" role="cell">'+escapeHtml(row.rankingResult||'-')+'</span>'+
          '<span class="gradCellText" role="cell">'+escapeHtml(row.remarks||'-')+'</span>'
      });
    }

    function setPromotionDetailEnabled(enabled){
      const button=$('promotionDetailButton');
      if(button)button.disabled=!enabled;
    }

    function renderPromotionPublicationState(item){
      const state=$('promotionPublicationState');
      if(!state)return;

      if(!item){
        state.classList.remove('is-published');
        state.innerHTML=
          '<span class="promotionPublicationDot" aria-hidden="true"></span>'+
          '<div><small>PUBLICATION STATUS</small><strong>NO PUBLISHED SEMESTER</strong></div>';
        return;
      }

      const number=Number(item.semesterNumber);
      const reason=AcademicPublicationControl.publicationReason(
        number,
        promotionCatalogLatestNumber
      );
      state.classList.add('is-published');
      state.innerHTML=
        '<span class="promotionPublicationDot" aria-hidden="true"></span>'+
        '<div><small>PUBLICATION STATUS</small><strong>PUBLISHED • '+
        escapeHtml(reason)+'</strong></div>';
    }

    function populatePromotionSemesterSelect(){
      const select=$('promotionSemesterSelect');
      if(!select)return;

      if(!promotionPublishedCatalog.length){
        select.innerHTML='<option value="">NO PUBLISHED SEMESTER AVAILABLE</option>';
        select.disabled=true;
        renderPromotionPublicationState(null);
        return;
      }

      select.innerHTML=promotionPublishedCatalog
        .slice()
        .sort((a,b)=>Number(b.semesterNumber)-Number(a.semesterNumber))
        .map(item=>
          '<option value="'+escapeHtml(item.sheetName)+'">'+
          escapeHtml(item.sheetName)+
          '</option>'
        )
        .join('');
      select.disabled=false;
    }

    async function getPublishedPromotionCatalog(){
      await AcademicPublicationControl.reload();
      const catalog=await AcademicPublicationControl.getCatalog(false);
      promotionCatalogLatestNumber=catalog.length
        ?Math.max(...catalog.map(item=>Number(item.semesterNumber)).filter(Number.isFinite))
        :-1;

      promotionPublishedCatalog=catalog
        .filter(item=>
          item&&
          Number.isInteger(Number(item.semesterNumber))&&
          AcademicPublicationControl.isPublished(
            Number(item.semesterNumber),
            promotionCatalogLatestNumber
          )
        )
        .sort((a,b)=>Number(a.semesterNumber)-Number(b.semesterNumber));

      return promotionPublishedCatalog.slice();
    }

    function publishedPromotionCatalogItem(sheetName){
      const wanted=String(sheetName||'').trim();
      return promotionPublishedCatalog.find(item=>
        String(item&&item.sheetName||'').trim()===wanted
      )||null;
    }

    async function loadPromotionRecapSemester(sheetName){
      const item=publishedPromotionCatalogItem(sheetName);
      const content=$('promotionContent');
      const select=$('promotionSemesterSelect');

      promotionData=null;
      setPromotionDetailEnabled(false);

      if(!item){
        renderPromotionPublicationState(null);
        if(content){
          content.innerHTML=
            '<div class="promotionUnavailable">'+
              '<span>PUBLICATION REQUIRED</span>'+
              '<strong>This semester is not available for Promotion Recap.</strong>'+
              '<p>Only Academic Record semesters currently published by Administrator can be opened here.</p>'+
            '</div>';
        }
        return;
      }

      const number=Number(item.semesterNumber);
      if(!AcademicPublicationControl.isPublished(number,promotionCatalogLatestNumber)){
        if(select)select.value='';
        renderPromotionPublicationState(null);
        if(content){
          content.innerHTML=
            '<div class="promotionUnavailable">'+
              '<span>UNPUBLISHED SEMESTER</span>'+
              '<strong>Promotion Recap access is locked.</strong>'+
              '<p>Publish this Academic Record semester through Administrator before the recap can be viewed.</p>'+
            '</div>';
        }
        return;
      }

      const token=++promotionLoadToken;
      renderPromotionPublicationState(item);
      text('modalSub','Selected semester: '+item.sheetName+' • Loading promotion data...');
      if(content){
        content.innerHTML=
          '<div class="promotionRecapLoading">'+
            '<span></span><span></span><span></span>'+
            '<strong>Loading '+escapeHtml(item.sheetName)+' Promotion Recap...</strong>'+
          '</div>';
      }

      try{
        const data=await GakuseiDataService.getPromotionRecap(item.sheetName);
        if(token!==promotionLoadToken)return;

        /* Re-check the publication state before exposing the loaded recap. */
        if(!AcademicPublicationControl.isPublished(number,promotionCatalogLatestNumber)){
          promotionData=null;
          setPromotionDetailEnabled(false);
          if(content){
            content.innerHTML=
              '<div class="promotionUnavailable">'+
                '<span>UNPUBLISHED SEMESTER</span>'+
                '<strong>Promotion Recap access is locked.</strong>'+
                '<p>This semester is no longer published.</p>'+
              '</div>';
          }
          return;
        }

        if(!data||!data.success){
          if(content){
            content.innerHTML='<div class="empty">'+
              escapeHtml(data&&data.message||'Unable to load.')+
            '</div>';
          }
          return;
        }

        promotionData=data;
        renderPromotion(data);
        setPromotionDetailEnabled(true);
      }catch(error){
        if(token!==promotionLoadToken)return;
        if(content){
          content.innerHTML='<div class="empty">'+escapeHtml(error.message||error)+'</div>';
        }
      }
    }

    async function openPromotionRecap(){
      promotionData=null;
      promotionPublishedCatalog=[];
      promotionCatalogLatestNumber=-1;
      ++promotionLoadToken;

      $('promotionModal').classList.remove('hidden');
      $('promotionModal').querySelector('.modalCard').scrollTop=0;
      setPromotionDetailEnabled(false);

      const select=$('promotionSemesterSelect');
      if(select){
        select.disabled=true;
        select.innerHTML='<option value="">LOADING PUBLISHED SEMESTERS...</option>';
      }
      text('modalSub','Synchronizing Academic Publication settings...');
      renderPromotionPublicationState(null);
      $('promotionContent').innerHTML=
        '<div class="promotionRecapLoading">'+
          '<span></span><span></span><span></span>'+
          '<strong>Checking published Academic Record semesters...</strong>'+
        '</div>';

      try{
        const published=await getPublishedPromotionCatalog();
        populatePromotionSemesterSelect();

        if(!published.length){
          text('modalSub','No published Academic Record semester is currently available.');
          $('promotionContent').innerHTML=
            '<div class="promotionUnavailable">'+
              '<span>NO PUBLISHED SEMESTER</span>'+
              '<strong>Promotion Recap is not available yet.</strong>'+
              '<p>An Administrator must publish an Academic Record semester before its promotion result can be accessed.</p>'+
            '</div>';
          return;
        }

        const latestPublished=published[published.length-1];
        if(select)select.value=latestPublished.sheetName;
        await loadPromotionRecapSemester(latestPublished.sheetName);
      }catch(error){
        text('modalSub','Unable to synchronize publication settings.');
        $('promotionContent').innerHTML='<div class="empty">'+escapeHtml(error.message||error)+'</div>';
      }
    }

    async function changePromotionRecapSemester(){
      const select=$('promotionSemesterSelect');
      if(!select||select.disabled)return;
      const selected=String(select.value||'').trim();
      if(!selected)return;
      await loadPromotionRecapSemester(selected);
    }

    function closePromotionRecap(){
      ++promotionLoadToken;
      $('promotionModal').classList.add('hidden');
    }

    function renderPromotion(data){
      text(
        'modalSub',
        'Selected semester: '+(data.semesterTitle||'-')+
        ' • Updated: '+(data.generatedAt||'-')
      );
      const s=data.summary||{},rows=Array.isArray(data.rows)?data.rows:[];
      /* V160 — rows are grouped per Nensei; every group starts collapsed. */
      const groups=[];
      const byLabel=new Map();
      rows.forEach(row=>{
        const label=String(row&&row.nenseiLabel||'').trim()||'UNSPECIFIED NENSEI';
        if(!byLabel.has(label)){byLabel.set(label,[]);groups.push(label)}
        byLabel.get(label).push(row);
      });
      const nenseiNumber=label=>{const m=String(label).match(/\d+/);return m?Number(m[0]):999};
      groups.sort((a,b)=>nenseiNumber(a)-nenseiNumber(b)||a.localeCompare(b));

      let html=
        '<div class="summary">'+
          summaryCard('Total Students',s.total||0)+
          summaryCard('Promoted',s.promoted||0)+
          summaryCard('Retained',s.retained||0)+
          summaryCard('Unspecified',s.unspecified||0)+
        '</div>'+
        recapToolbarHtml(groups.length)+
        '<div class="promotionRecapBody gradList">';

      if(!groups.length){
        html+='<div class="empty">No student promotion record was found for this semester.</div>';
      }

      groups.forEach(label=>{
        const groupRows=byLabel.get(label)||[];
        const promoted=groupRows.filter(row=>gradeClass(row.gradeStatus)==='promoted').length;
        const retained=groupRows.filter(row=>gradeClass(row.gradeStatus)==='retained').length;
        html+=promotionDesktopGroup(label,groupRows,promoted,retained);
      });

      html+='</div>';
      $('promotionContent').innerHTML=html;
      bindGradImages($('promotionContent'));
    }
    function summaryCard(label,value){return'<div class="summaryCard"><div class="summaryLabel">'+label+'</div><div class="summaryValue">'+value+'</div></div>'}
    async function openPromotionDocumentReview(){
      if(!promotionData||pdfBusy)return;

      pdfBusy=true;
      showPdf('Preparing Nensei Promotion Recap review...');

      try{
        /* page breaks are measured, so the fonts must be there first */
        await loadDecreeFonts(JSON.stringify((promotionData.rows||[]).map(row=>[row.namaLatin,row.namaKanji,row.asrama,row.remarks,row.gradeStatus,row.rankingResult]))+' 年生 ō 0123456789 Nensei Promotion Recap');
        await withTimeout(SiteText.load(false).catch(()=>false),4000,false);
        promotionData.officials=SchoolOfficials.semester(promotionData.semesterNumber||BookPages.numberOf(promotionData.semesterTitle));
        const pages=createPromotionPages(promotionData);
        await openDocumentReview({
          title:'NENSEI PROMOTION RECAP',
          subtitle:'Selected semester: '+(promotionData.semesterTitle||'-')+' • '+pages.length+' page'+(pages.length===1?'':'s'),
          fileName:'MAHOUTOKORO_NENSEI_PROMOTION_RECAP_'+safeName(promotionData.semesterTitle)+'.pdf',
          pages,
          documentData:{kind:'promotion',data:promotionData}
        });
        setStatus('Nensei Promotion Recap is ready in the review window.');
      }catch(error){
        setStatus('Document error: '+(error.message||error));
      }finally{
        pdfBusy=false;
        hidePdf();
      }
    }







    async function buildAcademicPdf(payload){
      if(!payload||!payload.success)throw new Error('Invalid document payload.');

      const copy=JSON.parse(JSON.stringify(payload));
      copy.assets=copy.assets||{};

      const availableRecords=(copy.records||[]).filter(record=>record.sourceAvailable!==false);
      if(!availableRecords.length)throw new Error('No recorded semester is available for this document.');

      RecordLink.findShort();
      const book=await makeAcademicBook(copy);
      await openDocumentReview({
        title:'ACADEMIC RECORDS',
        subtitle:decreeKnown(copy.student&&copy.student.namaLatin)||'',
        fileName:copy.fileName||'MAHOUTOKORO_ACADEMIC_RECORDS.pdf',
        book,
        documentData:{kind:'academic',payload:copy}
      });

      return 'reviewed';
    }

const decreeKnown=value=>{const v=String(value==null?'':value).replace(/\s+/g,' ').trim();return v&&!/^[-–—]+$/.test(v)?v:''};
const decreeValue=value=>escapeHtml(decreeKnown(value)||'–');
/* "1ST RANK" → "1st rank", "PROMOTED" → "Promoted" */
function decreeSentence(value){
  const v=gakuseiYear(decreeKnown(value)).toLocaleLowerCase('en-US');
  return v.replace(/^\p{L}/u,letter=>letter.toLocaleUpperCase('en-US'));
}
const decreeList=(items,last)=>items.length<2?items.join(''):items.slice(0,-1).join(', ')+' '+last+' '+items[items.length-1];
/* "光明の指導者 (Kōmyō no Shidōsha / Pembimbing Cahaya Sihir)" → brush kanji + reading */
function decreeTitle(value){
  const raw=String(value==null?'':value).normalize('NFKC').replace(/\s+/g,' ').trim();
  const match=raw.match(/^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー・々〆]+)\s*(.*)$/u);
  if(!match)return{kanji:'',reading:raw||'–'};
  let reading=match[2].replace(/^[—–\-:·]\s*/,'');
  const wrapped=reading.match(/^\(([^()]*)\)$/);
  if(wrapped)reading=wrapped[1];
  reading=reading.replace(/\s*\(([^()]*)\)\s*$/,', $1').replace(/\s*\/\s*/g,', ').replace(/\s+[—–]\s+/g,', ');
  return{kanji:match[1],reading};
}




/* Fonts are fetched only when such a document is opened. */
const DECREE_FONTS='https://fonts.googleapis.com/css2?family=Cinzel:wght@500&family=Crimson+Pro:ital,wght@0,400;0,700;1,400&family=Yuji+Boku&display=swap';
let decreeFontLink=null;
async function loadDecreeFonts(words){
  if(!decreeFontLink)decreeFontLink=new Promise(resolve=>{
    const link=document.createElement('link');
    link.rel='stylesheet';link.crossOrigin='anonymous';link.href=DECREE_FONTS;
    link.onload=()=>resolve(true);
    link.onerror=()=>{decreeFontLink=null;link.remove();resolve(false)};
    document.head.appendChild(link);
  });
  await withTimeout(decreeFontLink,5000,false);
  await withTimeout(Promise.all([
    ['400 24px "Crimson Pro"',words],['700 24px "Crimson Pro"',words],['italic 400 24px "Crimson Pro"',words],['500 24px "Cinzel"',words],
    ['400 24px "Yuji Boku"',(words.match(/[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff]/g)||['年']).join('')]
  ].map(([font,sample])=>document.fonts.load(font,sample).catch(()=>null))),6000,null);
}

/* For the download, embed only the font pieces whose letters appear on the
   page: complete, small, and never cut off by the generic font timeout. */
const decreeFontPieces=new Map();
async function decreeFontCss(page){
  try{
    const letters=new Set(Array.from(page.textContent||'').map(letter=>letter.codePointAt(0)));
    const css=await(await fetch(DECREE_FONTS)).text();
    const faces=(css.match(/@font-face\s*\{[^}]*\}/g)||[]).filter(face=>{
      const range=(face.match(/unicode-range:\s*([^;}]+)/i)||[])[1];
      if(!range)return true;
      return range.split(',').some(part=>{
        const [from,to]=part.trim().replace(/^U\+/i,'').split('-'),low=parseInt(from.replace(/\?/g,'0'),16),high=parseInt((to||from).replace(/\?/g,'F'),16);
        for(const letter of letters)if(letter>=low&&letter<=high)return true;
        return false;
      });
    });
    const embedded=await Promise.all(faces.map(async face=>{
      const url=(face.match(/url\(\s*["']?([^"')]+)["']?\s*\)/)||[])[1];
      if(!url)return'';
      if(!decreeFontPieces.has(url))decreeFontPieces.set(url,fetch(url).then(response=>response.blob()).then(blob=>new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);
      })));
      return face.replace(url,await decreeFontPieces.get(url));
    }));
    return embedded.join('\n');
  }catch(error){
    console.warn('Decree fonts could not be embedded; using the general method.',error);
    return'';
  }
}


    


function transcriptElement(tag,className,html,parent){
  const element=document.createElement(tag);
  if(className)element.className=className;
  if(html)element.innerHTML=html;
  if(parent)parent.appendChild(element);
  return element;
}
/* one row per subject, one column per year */
function transcriptSubjectRows(rows){
  const subjects=new Map(),last=Math.max(6,...rows.map(row=>Number(row.nensei)||0));
  rows.forEach(row=>{
    const name=String(row.subjectName||'').replace(/\s+/g,' ').trim().replace(/\s*[1-7]\s*(?:年\s*生|NENSEI)\s*$/i,'')||'–';
    const key=name.toLocaleLowerCase('en-US');
    if(!subjects.has(key))subjects.set(key,{name,marks:Array.from({length:last},()=>[])});
    subjects.get(key).marks[Math.max(1,Number(row.nensei)||1)-1].push(row.score);
  });
  return{last,list:Array.from(subjects.values())};
}

/* =====================================================================
   V185 — SCHOOL DOCUMENTS AS LETTERS
   An ivory letter in a black envelope lined with maroon: gilt edges, an
   embossed frame, blind waves, the school seal pressed into the paper, a
   portrait stamp and gold wax. The paper is drawn here once per visit, so it
   adds no downloads. Used by the Nensei Promotion Recap; long ones continue
   on further pages and nothing is left out.
   ===================================================================== */
const LETTER_ART={
  seal:'data:image/webp;base64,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',
  wax:'data:image/webp;base64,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'
};

const LetterPaper=(()=>{
  const W=1632,H=2688,MID=816,TOP=196,LEFT=140,RIGHT=1492;
  const FOIL=[[0,154,116,68],[.12,201,160,102],[.24,241,220,175],[.33,199,159,99],[.47,165,125,73],[.6,224,192,138],[.7,247,232,198],[.8,198,156,95],[1,154,116,68]];
  /* where the school seal is pressed: centre and size */
  const SEALS={letter:[1264,752,300],recap:[1280,564,216]};
  const done=new Map();
  const sheet=(w,h)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
  const soft=(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)};
  /* the same seed every time: a letter always looks the same */
  const dice=seed=>()=>{
    seed=seed+0x6D2B79F5|0;
    let t=Math.imul(seed^seed>>>15,1|seed);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return((t^t>>>14)>>>0)/4294967296;
  };

  /* Gaussian blur; edges wrap so that a tile repeats without a seam */
  function blur(source,w,h,sigma){
    const reach=Math.ceil(sigma*3),kernel=[];let total=0;
    for(let i=-reach;i<=reach;i++){const v=Math.exp(-i*i/(2*sigma*sigma));kernel.push(v);total+=v}
    let from=source;
    [[1,0],[0,1]].forEach(([dx])=>{
      const to=new Float32Array(w*h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        let sum=0;
        for(let i=-reach;i<=reach;i++)sum+=kernel[i+reach]*(dx?from[y*w+((x+i)%w+w)%w]:from[((y+i)%h+h)%h*w+x]);
        to[y*w+x]=sum/total;
      }
      from=to;
    });
    return from;
  }
  /* a height map lit from the upper left */
  function light(height,w,h,strength){
    const lit=new Float32Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const gx=height[y*w+(x+1)%w]-height[y*w+(x+w-1)%w],gy=height[(y+1)%h*w+x]-height[(y+h-1)%h*w+x];
      lit[y*w+x]=-(gx*.31+gy*.39)*strength;
    }
    return lit;
  }
  function cotton(size){
    const height=new Float32Array(size*size);
    [[1.1,.55,3],[3.2,.9,4],[9,1.6,5]].forEach(([sigma,weight,seed])=>{
      const r=dice(seed),raw=new Float32Array(size*size);
      for(let i=0;i<raw.length;i++)raw[i]=r()+r()+r()+r()-2;
      const smooth=blur(raw,size,size,sigma);
      let power=0;for(let i=0;i<smooth.length;i++)power+=smooth[i]*smooth[i];
      const gain=weight/Math.sqrt(power/smooth.length);
      for(let i=0;i<smooth.length;i++)height[i]+=smooth[i]*gain;
    });
    return light(height,size,size,.021);
  }
  /* seigaiha: rows of overlapping wave scales, one repeat */
  function waves(R,rings,strength){
    const w=2*R,h=R,height=new Float32Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      for(let j=5;j>=-1;j--){
        const cy=j*R/2,off=j%2?R:0,dx=((x-off+R)%w+w)%w-R,r=Math.hypot(dx,y-cy);
        if(r<R&&y<=cy){const t=r/R;height[y*w+x]=(.5+.5*Math.cos(t*rings*2*Math.PI))*soft(0,.06,1-t);break}
      }
    }
    return light(blur(height,w,h,1.3),w,h,strength);
  }
  const foilTable=(()=>{
    const table=new Uint8Array(1024*3);
    for(let i=0;i<1024;i++){
      const t=i/1023;let k=1;while(FOIL[k][0]<t)k++;
      const a=FOIL[k-1],b=FOIL[k],f=(t-a[0])/(b[0]-a[0]);
      for(let c=0;c<3;c++)table[i*3+c]=a[c+1]+(b[c+1]-a[c+1])*f;
    }
    return table;
  })();
  const foilAt=(x,y)=>Math.floor(((x*.0011+y*.00042)%1)*1023)*3;
  function foilFill(x){
    const end=1/(.0011*.0011+.00042*.00042),g=x.createLinearGradient(0,0,.0011*end*4,.00042*end*4);
    for(let k=0;k<4;k++)FOIL.forEach(([at,a,b,c])=>g.addColorStop(Math.min(1,(k+at)/4),'rgb('+a+','+b+','+c+')'));
    return g;
  }

  /* outlines, all symmetrical about the middle (d = distance from it) */
  const flapTop=d=>d<=20?16+d/2:26+626*(d-20)/756;
  const pocketTop=d=>2360+224*(1-d/776);
  const foldTop=d=>d<=16?2500:d<=36?2500+8*(d-16)/20:2508+140*(d-36)/740;
  const foldLine=d=>d<=32?2522+6*(d/32)*(d/32):2528+132*(d-32)/716;

  function paint(pixels){
    const N=512,paper=cotton(N),big=waves(76,4,.6),small=waves(58,3,.775),r=dice(8),grain=new Float32Array(4096);
    for(let i=0;i<4096;i++)grain[i]=(r()+r()+r()-1.5)*2.4;
    const glowX=new Float32Array(W),sheen=new Float32Array(W);
    for(let x=0;x<W;x++){glowX[x]=Math.exp(-(((x-MID)/900)**2));sheen[x]=1+.10*Math.exp(-(((x-560)/420)**2))}
    for(let y=0;y<H;y++){
      const glowY=Math.exp(-(((y-480)/900)**2)),night=Math.exp(-(((y-260)/420)**2))*18,rise=soft(1960,2500,y),row=(y%N)*N;
      for(let x=0;x<W;x++){
        const d=Math.abs(x+.5-MID),i=(y*W+x)*4,speck=grain[(x*7+y*131+(x*y>>3))&4095],lit=paper[row+x%N];
        const inside=d<776,front=inside?(y-pocketTop(d))*.96:-1e3,fold=inside?(y-foldTop(d))*.982:-1e3,open=inside&&y<2648;
        const onLetter=x>=LEFT&&x<RIGHT&&y>=TOP&&(y<2584||front<0);
        let R,G,B;
        if(open&&front>=0){
          /* the front of the envelope: two side folds and the lower fold */
          let shade=(fold>=0?1.26:1.10)*sheen[x]*(1+lit*.55)*(1+(fold>=0?small[(y%58)*116+(x+37)%116]:small[(y%58)*116+x%116]));
          if(fold<0)shade*=1-.5*Math.exp(Math.min(0,fold+5)/16);
          shade*=1-.30*soft(-60,0,Math.max(d-776,y-2648));
          R=29*shade;G=23*shade;B=25*shade;
          const edge=(fold>=0&&fold<2.2?1:0)+(front<2.2&&fold<0?1:0);
          if(edge){R+=26;G+=22;B+=16}
          const line=fold>=0?Math.abs(y-foldLine(d))*.982:Math.abs(y-pocketTop(d)-22)*.96,gold=Math.max(0,Math.min(1,1.9-line));
          if(gold&&(fold>=0||fold<-3)){const f=foilAt(x,y);R+=(foilTable[f]-R)*gold;G+=(foilTable[f+1]-G)*gold;B+=(foilTable[f+2]-B)*gold}
        }else if(onLetter){
          const edge=Math.min(x-LEFT,RIGHT-1-x,y-TOP);
          if(edge<4){const f=foilAt(x,y);R=foilTable[f];G=foilTable[f+1];B=foilTable[f+2]}
          else{
            let shade=(1+lit*.85)*(1+rise*big[(y%76)*152+x%152]);
            if(front>-150)shade*=1-.60*Math.exp((front+8>0?0:front+8)/24);
            R=250*shade;G=246*shade;B=237*shade;
          }
        }else{
          const cap=flapTop(Math.min(d,776)),over=(y-cap)*(y<650?.77:1);
          let shade=1;
          if(open&&over>=0){
            const lined=y>=672?742-d:y<=664?(y-62-602*d/728)*.77:-1;
            if(lined>=0&&(y<=664||y<2600)){
              const rim=y>=672?Math.min(lined,y-672):Math.min(lined,664-y);
              R=74+night+speck*.45;G=16+night*.35+speck*.45;B=27+night*.38+speck*.45;
              const gold=Math.max(0,Math.min(1,2.6-rim));
              if(gold){const f=foilAt(x,y);R+=(foilTable[f]-R)*gold;G+=(foilTable[f+1]-G)*gold;B+=(foilTable[f+2]-B)*gold}
            }else{
              const tone=1.05*(1+lit*.55);R=29*tone;G=23*tone;B=25*tone;
            }
            if(y>680)shade*=1-.30*soft(-60,0,Math.max(d-776,y-2648));
          }else{
            const glow=glowX[x]*glowY*15,side=Math.max(0,d-776),above=Math.max(0,-(y-14-cap)*.77),below=Math.max(0,y-2662);
            const away=Math.hypot(side,Math.max(above,below));
            R=13+glow+speck*.5;G=10+glow*.6+speck*.5;B=10+glow*.5+speck*.5;
            shade*=1-.75*Math.exp(-away/26);
            if(over>-1&&y<650){const a=Math.max(0,over+1);R+=(30-R)*a;G+=(24-G)*a;B+=(26-B)*a;shade=shade+(1-shade)*a}
          }
          /* the letter's own shadow */
          const sx=Math.max(146-x,x-1498,0),sy=Math.max(208-y,0);
          if(sx<90&&sy<90)shade*=1-.62*Math.exp(-Math.hypot(sx,sy)/18);
          R*=shade;G*=shade;B*=shade;
        }
        pixels[i]=R;pixels[i+1]=G;pixels[i+2]=B;pixels[i+3]=255;
      }
    }
  }

  /* press a relief into the letter, never into the envelope */
  function press(pixels,lit,x0,y0,w,h,flat){
    for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
      const px=x0+x,py=y0+y;
      if(px<LEFT+4||px>=RIGHT-4||py<TOP+4||py>=pocketTop(Math.abs(px+.5-MID)))continue;
      const i=(py*W+px)*4,v=1+lit[y*w+x]-(flat?flat[y*w+x]:0);
      pixels[i]*=v;pixels[i+1]*=v;pixels[i+2]*=v;
    }
  }
  /* corners turned inwards, the Japanese way */
  function frame(x,x0,y0,x1,y1,q){
    x.beginPath();x.moveTo(x0+q,y0);x.lineTo(x1-q,y0);x.arc(x1,y0,q,Math.PI,Math.PI/2,true);x.lineTo(x1,y1);
    x.moveTo(x0,y1);x.lineTo(x0,y0+q);x.arc(x0,y0,q,Math.PI/2,0,true);
  }
  const outer=x=>frame(x,166,222,1466,2680,30),inner=x=>frame(x,188,244,1444,2680,30);
  function strip(x0,y0,w,h,draws){
    const height=new Float32Array(w*h);
    draws.forEach(([path,width,sigma,weight])=>{
      const c=sheet(w,h),x=c.getContext('2d');
      x.translate(-x0,-y0);path(x);x.lineWidth=width;x.strokeStyle='#000';x.stroke();
      const data=x.getImageData(0,0,w,h).data,alpha=new Float32Array(w*h);
      for(let i=0;i<alpha.length;i++)alpha[i]=data[i*4+3]/255;
      const smooth=blur(alpha,w,h,sigma);
      for(let i=0;i<alpha.length;i++)height[i]+=smooth[i]*weight;
    });
    return light(height,w,h,1);
  }

  const star=(x,cx,cy,s)=>{
    const k=s*.16;
    x.beginPath();x.moveTo(cx,cy-s);
    x.quadraticCurveTo(cx+k,cy-k,cx+s,cy);x.quadraticCurveTo(cx+k,cy+k,cx,cy+s);
    x.quadraticCurveTo(cx-k,cy+k,cx-s,cy);x.quadraticCurveTo(cx-k,cy-k,cx,cy-s);x.fill();
  };
  function sky(x){
    const r=dice(14),kept=[];
    for(let n=0;n<2600;n++){
      const px=76+r()*1480,py=88+r()*1720,d=Math.abs(px-MID);
      const clear=py<TOP-8?py>62+602*d/728+16&&!(d<58&&py<190):py>690&&d>MID-LEFT+10&&d<734;
      if(clear&&kept.every(([a,b])=>(px-a)**2+(py-b)**2>1156))kept.push([px,py]);
    }
    x.fillStyle=foilFill(x);
    kept.forEach(([px,py],i)=>{
      if(i%3){x.globalAlpha=.5+r()*.45;x.beginPath();x.arc(px,py,1.2+r()*1.8,0,7);x.fill()}
      else{x.globalAlpha=.6+r()*.4;star(x,px,py,6.4+r()*6.4)}
    });
    x.globalAlpha=1;star(x,MID,138,34);
    x.save();x.translate(MID,138);x.rotate(Math.PI/4);star(x,0,0,18);x.restore();
  }
  /* the portrait stamp; photo and wording are laid over it on the page */
  function stamp(x){
    const w=292,h=372,c=sheet(w,h),s=c.getContext('2d');
    s.fillStyle='#fffdf8';s.fillRect(0,0,w,h);
    const g=s.createLinearGradient(20,20,272,352);g.addColorStop(0,'#2b2224');g.addColorStop(1,'#0f0b0c');
    s.fillStyle=g;s.fillRect(20,20,252,332);
    s.save();s.beginPath();s.rect(20,20,252,332);s.clip();s.strokeStyle='rgba(227,189,128,.42)';s.lineWidth=1.1;
    for(let i=0;i<24;i++){s.beginPath();s.ellipse(146,140,168,68,i*Math.PI/24,0,Math.PI*2);s.stroke()}
    s.restore();
    s.strokeStyle='#dcb678';s.lineWidth=2;s.strokeRect(26,26,240,320);
    s.globalCompositeOperation='destination-out';
    for(let i=0;i<=11;i++)[0,h].forEach(y=>{s.beginPath();s.arc(w*i/11,y,7.8,0,7);s.fill()});
    for(let i=1;i<14;i++)[0,w].forEach(px=>{s.beginPath();s.arc(px,h*i/14,7.8,0,7);s.fill()});
    x.save();x.shadowColor='rgba(60,30,20,.42)';x.shadowBlur=8;x.shadowOffsetY=3;x.drawImage(c,240,494);x.restore();
    x.save();x.shadowColor='rgba(20,0,4,.6)';x.shadowBlur=6;x.shadowOffsetY=2;x.fillStyle=foilFill(x);x.beginPath();x.arc(386,642,112,0,7);x.fill();x.restore();
  }

  function draw(kind,seal){
    const c=sheet(W,H),x=c.getContext('2d',{willReadFrequently:true});
    if(!x)return'';
    const image=x.createImageData(W,H),pixels=image.data;
    paint(pixels);
    [[LEFT,TOP,RIGHT-LEFT,110],[LEFT,300,80,2240],[RIGHT-80,300,80,2240]].forEach(([x0,y0,w,h])=>
      press(pixels,strip(x0,y0,w,h,[[outer,14,1.7,.95],[inner,2.5,2.2,.5]]),x0,y0,w,h));
    const place=SEALS[kind];
    if(place&&seal){
      const [cx,cy,n]=place,s=sheet(n,n),q=s.getContext('2d'),k=n/300;
      q.drawImage(seal,0,0,n,n);
      const data=q.getImageData(0,0,n,n).data,height=new Float32Array(n*n),flat=new Float32Array(n*n);
      for(let i=0;i<n*n;i++){height[i]=data[i*4]/255*2.05*k;flat[i]=.045*(1-soft(128*k,144*k,Math.hypot(i%n-n/2,Math.floor(i/n)-n/2)))}
      press(pixels,light(blur(height,n,n,.7),n,n,.70),cx-n/2,cy-n/2,n,n,flat);
    }
    x.putImageData(image,0,0);
    sky(x);
    /* gold line inside the raised border, ending behind the envelope */
    x.save();x.beginPath();x.moveTo(LEFT,TOP);x.lineTo(RIGHT,TOP);x.lineTo(RIGHT,pocketTop(RIGHT-MID));x.lineTo(MID,2584);x.lineTo(LEFT,pocketTop(MID-LEFT));x.closePath();x.clip();
    inner(x);x.lineWidth=2.6;x.strokeStyle=foilFill(x);x.stroke();x.restore();
    if(kind==='letter')stamp(x);
    return c.toDataURL('image/jpeg',.92);
  }

  function paper(kind){
    if(!done.has(kind))done.set(kind,new Promise(resolve=>{
      const seal=new Image();
      seal.onload=()=>resolve(draw(kind,seal));seal.onerror=()=>resolve(draw(kind,null));
      seal.src=LETTER_ART.seal;
    }));
    return done.get(kind);
  }
  function lay(page,kind){
    const image=new Image();
    image.className='dcPaper';image.alt='';
    image.dataset.assetState='loading';image.dataset.keepSource='true';
    const settle=state=>{image.dataset.assetState=state};
    image.onload=()=>settle('loaded');image.onerror=()=>settle('failed');
    paper(kind).then(source=>{if(source)image.src=source;else settle('failed')}).catch(()=>settle('failed'));
    page.appendChild(image);
  }
  return{lay};
})();

const letterHouse=student=>decreeKnown(student.asrama&&student.asrama.name).toLocaleLowerCase('en-US').replace(/(^|\s)\p{L}/gu,letter=>letter.toLocaleUpperCase('en-US'));

/* letterhead, student and signatures; `facts` are [label, html] pairs and
   `brief` is the line under the name on further pages. A letter that is not
   about one student brings its own `intro` and house `crests`. */
function letterSheet(payload,{title,first,className,facts,brief,kind,crests,intro}){
  const student=payload.student||{},assets=payload.assets||{};
  const page=pdfPage('decreePage letterPage'+(className?' '+className:'')+(first?'':' is-next'));
  page.dataset.photographic='true';
  LetterPaper.lay(page,first?kind||'letter':'letterNext');
  const urls=(list,one)=>uniqueImageUrls([...(Array.isArray(list)?list:[]),one]);
  const body=transcriptElement('div','lrBody','',page);

  const head=transcriptElement('div','lrHead','',body);
  appendDocumentImage(transcriptElement('div','lrCrest','',head),urls(assets.headerLogoUrls,assets.headerLogo).concat(PROMOTION_LOGO_DATA_URL),'lrCrestImage','Mahoutokoro school logo','LOGO');
  transcriptElement('div','lrTitle','<h1>'+title+'</h1><p>Mahoutokoro Institute of Spirit and Magic</p>',head);
  if(crests){
    const box=transcriptElement('div','lrCrest is-group','',head);
    crests.forEach(list=>appendDocumentImage(transcriptElement('div','','',box),list,'lrCrestImage','House logo',''));
  }else appendDocumentImage(transcriptElement('div','lrCrest','',head),urls(assets.dormLogoUrls,assets.dormLogo),'lrCrestImage','House logo','HOUSE');

  const name=decreeKnown(student.namaLatin)||'–',kanji=decreeKnown(student.namaKanji);
  const latin='<div class="lrLatin"><span>'+escapeHtml(name)+'</span></div>';
  const brush=kanji?'<div class="lrKanji'+(kanji.length>8?' is-long':'')+'" lang="ja">'+escapeHtml(kanji)+'</div>':'';
  if(intro)intro(body);
  else if(first){
    const who=transcriptElement('div','lrWho','',body);
    const portrait=transcriptElement('div','lrStamp','',who);
    appendDocumentImage(transcriptElement('div','lrPhoto','',portrait),urls(assets.photoUrls,assets.photo),'lrPhotoImage','Student photo','PHOTO UNAVAILABLE');
    transcriptElement('div','lrStampText','<b lang="ja">魔法所</b><span>Mahoutokoro</span>',portrait);
    transcriptElement('div','lrName',latin+brush+'<div class="lrFacts">'+facts.map(([label,value])=>'<div><em>'+label+'</em><span>'+value+'</span></div>').join('')+'</div>',who);
  }else{
    transcriptElement('div','lrBrief',latin+'<div class="lrBriefLine">'+brush+'<span>'+brief+'</span></div>',body);
  }

  const flow=transcriptElement('div','lrFlow','',body);
  const space=transcriptElement('div','lrSpace','',body);
  const signs=transcriptElement('div','lrSigns','',body);
  const sign=(role,who,stamps)=>{
    const block=transcriptElement('div','','',signs);
    appendDocumentImage(transcriptElement('div','lrHanko','',block),stamps,'stamp lrHankoImage',role+' hanko','');
    transcriptElement('p','','<em>'+role+'</em><strong>'+who+'</strong>',block);
  };
  const officials=payload.officials||SchoolOfficials.semester(0);
  sign(escapeHtml(officials.headmaster.title),escapeHtml(officials.headmaster.name),officials.headmaster.stamps);
  const issued=transcriptElement('div','lrIssued','<em>Issued</em><em>Page</em>',signs);
  sign('Report administration',escapeHtml(officials.affairs.name),officials.affairs.stamps);
  transcriptElement('div','lrWax','<img src="'+LETTER_ART.wax+'" alt="Mahoutokoro wax seal" data-keep-source="true">',page);
  return{page,body,flow,signs,latin:body.querySelector('.lrLatin'),
    number:(page,pages)=>{issued.innerHTML='<em>Issued '+escapeHtml(payload.generatedDateLatin||'')+'</em><em>Page '+page+' of '+pages+'</em>'},
    full:()=>space.offsetHeight<16||body.scrollHeight>body.clientHeight+1};
}

/* a long name first gets smaller, then takes a second line */
function fitLetterName(box){
  const text=box.firstElementChild,largest=parseFloat(getComputedStyle(box).fontSize);
  for(let size=largest;size>=24&&text.offsetWidth>box.clientWidth;size-=.5)box.style.setProperty('font-size',size+'px','important');
  if(text.offsetWidth>box.clientWidth)box.classList.add('is-wrapped');
}

/* =====================================================================
   V213 — ACADEMIC RECORDS, A BOOK THAT GROWS WITH EVERY SEMESTER
   One book for the whole time at school: the profile first, then one page per
   semester with the achievements of that semester. At the back the Devoted
   Student page (empty while the student is still studying) and the summary:
   every score, the final score, every achievement and every contribution.
   A retained semester leaves the book once that year was promoted; what was
   earned in it stays in the summary.
   Everything is drawn on canvas: leather covers, cotton paper, gold, the
   pages themselves and the leaf that turns. What is seen on screen is what
   is downloaded, one opened book per landscape sheet. Scores, rules and
   filtering come from buildTranscriptModel and are unchanged.
   BookArt    materials and ornaments (drawn here, no downloads)
   BookPages  the content, laid out page by page; nothing is ever cut off
   BookView   the book on screen: turning, dragging, zoom and sound
   ===================================================================== */
const BookArt=(()=>{
  const FOIL=[[0,'#8f6a37'],[.13,'#c79f63'],[.25,'#f2e0b4'],[.35,'#c99f61'],[.49,'#9f7843'],[.62,'#e1bf88'],[.72,'#f8ead0'],[.83,'#c69c5e'],[1,'#8f6a37']];
  const canvas=(w,h)=>Object.assign(document.createElement('canvas'),{width:Math.max(1,Math.round(w)),height:Math.max(1,Math.round(h))});
  const soft=(a,b,v)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)};
  /* the same seed every time: a book always looks the same */
  const dice=seed=>()=>{
    seed=seed+0x6D2B79F5|0;
    let t=Math.imul(seed^seed>>>15,1|seed);
    t=t+Math.imul(t^t>>>7,61|t)^t;
    return((t^t>>>14)>>>0)/4294967296;
  };
  /* Gaussian blur; edges wrap so that a tile repeats without a seam */
  function blur(source,w,h,sigma){
    const reach=Math.ceil(sigma*2.6),kernel=[];let total=0;
    for(let i=-reach;i<=reach;i++){const v=Math.exp(-i*i/(2*sigma*sigma));kernel.push(v);total+=v}
    const pass=(from,across)=>{
      const to=new Float32Array(w*h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        let sum=0;
        for(let i=-reach;i<=reach;i++)sum+=kernel[i+reach]*(across?from[y*w+((x+i)%w+w)%w]:from[((y+i)%h+h)%h*w+x]);
        to[y*w+x]=sum/total;
      }
      return to;
    };
    return pass(pass(source,true),false);
  }
  /* a height map lit from the upper left, as a see-through layer of light and shade */
  function relief(height,w,h,strength){
    const tile=canvas(w,h),x=tile.getContext('2d'),image=x.createImageData(w,h),pixels=image.data;
    for(let py=0;py<h;py++)for(let px=0;px<w;px++){
      const gx=height[py*w+(px+1)%w]-height[py*w+(px+w-1)%w],gy=height[(py+1)%h*w+px]-height[(py+h-1)%h*w+px],lit=-(gx*.62+gy*.78)*strength,i=(py*w+px)*4;
      if(lit>0)pixels[i]=pixels[i+1]=pixels[i+2]=255;
      pixels[i+3]=Math.min(255,Math.abs(lit)*255);
    }
    x.putImageData(image,0,0);
    return tile;
  }
  const once=make=>{let made=null;return()=>made||(made=make())};
  const cotton=once(()=>{
    const size=384,height=new Float32Array(size*size);
    [[1.1,.5,3],[3,.9,4],[8.5,1.5,5]].forEach(([sigma,weight,seed])=>{
      const r=dice(seed),raw=new Float32Array(size*size);
      for(let i=0;i<raw.length;i++)raw[i]=r()+r()+r()+r()-2;
      const smooth=blur(raw,size,size,sigma);
      let power=0;for(let i=0;i<smooth.length;i++)power+=smooth[i]*smooth[i];
      const gain=weight/Math.sqrt(power/smooth.length);
      for(let i=0;i<smooth.length;i++)height[i]+=smooth[i]*gain;
    });
    return relief(height,size,size,.021);
  });
  /* goat leather: small rounded pebbles with fine creases between them */
  const grain=once(()=>{
    const size=512,n=30,cell=size/n,r=dice(21),points=[],height=new Float32Array(size*size);
    for(let i=0;i<n*n;i++)points.push([(i%n+.12+r()*.76)*cell,(Math.floor(i/n)+.12+r()*.76)*cell]);
    const lift=points.map(()=>.72+r()*.28);
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const cx=Math.floor(x/cell),cy=Math.floor(y/cell);let near=1e9,next=1e9,top=1;
      for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
        const gx=(cx+i+n)%n,gy=(cy+j+n)%n,p=points[gy*n+gx];
        let dx=Math.abs(x-p[0]),dy=Math.abs(y-p[1]);
        if(dx>size/2)dx=size-dx;if(dy>size/2)dy=size-dy;
        const d=dx*dx+dy*dy*1.25;
        if(d<near){next=near;near=d;top=lift[gy*n+gx]}else if(d<next)next=d;
      }
      height[y*size+x]=soft(0,.42,(Math.sqrt(next)-Math.sqrt(near))/cell)*top;
    }
    const fine=new Float32Array(size*size);for(let i=0;i<fine.length;i++)fine[i]=r()-.5;
    const smooth=blur(height,size,size,1.5),dust=blur(fine,size,size,1);
    for(let i=0;i<smooth.length;i++)smooth[i]+=dust[i]*.42;
    return relief(smooth,size,size,.62);
  });
  /* seigaiha: rows of overlapping wave scales, one repeat */
  const waves=once(()=>{
    const R=88,rings=4,w=2*R,h=R,height=new Float32Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)for(let j=5;j>=-1;j--){
      const cy=j*R/2,off=j%2?R:0,dx=((x-off+R)%w+w)%w-R,d=Math.hypot(dx,y-cy);
      if(d<R&&y<=cy){const t=d/R;height[y*w+x]=(.5+.5*Math.cos(t*rings*2*Math.PI))*soft(0,.06,1-t);break}
    }
    return relief(blur(height,w,h,1.4),w,h,1.15);
  });
  let emblemTile=null;
  /* the school badge inside a rosette of fine engraved lines, like on a certificate; pressed without colour */
  function loadEmblem(){
    if(!emblemTile)emblemTile=new Promise(resolve=>{
      const image=new Image();
      image.onerror=()=>resolve(null);
      image.onload=()=>{
        const n=840,c=canvas(n,n),x=c.getContext('2d',{willReadFrequently:true}),mid=n/2,ring=(r,w)=>{x.beginPath();x.arc(mid,mid,r,0,7);x.lineWidth=w;x.stroke()};
        x.fillStyle='#000';x.fillRect(0,0,n,n);x.strokeStyle='#fff';
        /* two bands of waves woven into each other */
        [[345,42,20,6],[262,20,30,4]].forEach(([r,swing,waves,lines])=>{for(let k=0;k<lines;k++){
          x.beginPath();
          for(let i=0;i<=900;i++){const a=i*Math.PI/450,d=r+swing*Math.sin(waves*a+k*2*Math.PI/lines);x.lineTo(mid+d*Math.cos(a),mid+d*Math.sin(a))}
          x.lineWidth=3.2;x.globalAlpha=.8;x.stroke();
        }});
        x.globalAlpha=1;ring(410,8);ring(396,3);ring(293,4);ring(230,7);
        const data=x.getImageData(0,0,n,n).data,height=new Float32Array(n*n);
        for(let i=0;i<n*n;i++)height[i]=data[i*4]/255*.7;
        /* the badge fills the middle, without the empty rim of its picture; light parts stand higher */
        const trial=canvas(250,250),t=trial.getContext('2d',{willReadFrequently:true}),iw=image.naturalWidth,ih=image.naturalHeight;
        t.drawImage(image,0,0,250,250);
        const seen=t.getImageData(0,0,250,250).data;let x0=250,y0=250,x1=0,y1=0;
        for(let i=0;i<62500;i++)if(seen[i*4+3]>60){const px=i%250,py=Math.floor(i/250);x0=Math.min(x0,px);x1=Math.max(x1,px+1);y0=Math.min(y0,py);y1=Math.max(y1,py+1)}
        const size=360,badge=canvas(size,size),q=badge.getContext('2d',{willReadFrequently:true}),bw=(x1-x0)/250*iw,bh=(y1-y0)/250*ih,k=Math.min(size/bw,size/bh)*.88;
        q.imageSmoothingQuality='high';q.drawImage(image,x0/250*iw,y0/250*ih,bw,bh,(size-bw*k)/2,(size-bh*k)/2,bw*k,bh*k);
        const dots=q.getImageData(0,0,size,size).data,from=Math.round((n-size)/2);
        for(let y=0;y<size;y++)for(let px=0;px<size;px++){const i=(y*size+px)*4,a=dots[i+3]/255;if(a>.02)height[(y+from)*n+px+from]=a*(.6+1.3*(dots[i]*.3+dots[i+1]*.5+dots[i+2]*.2)/255)}
        resolve(relief(blur(height,n,n,1.15),n,n,.95));
      };
      image.src=PROMOTION_LOGO_DATA_URL;
    });
    return emblemTile;
  }

  /* every hanko in the same cinnabar ink, whatever red its picture has: the drawing
     alone is taken from the picture; the ink is a little denser along its edges */
  const inked=new Map();
  function ink(image){
    const name=(image.src||'').slice(-80)+(image.src||'').length;
    if(inked.has(name))return inked.get(name);
    const n=560,c=canvas(n,n),x=c.getContext('2d',{willReadFrequently:true}),iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height,k=n/Math.max(iw,ih);
    x.imageSmoothingQuality='high';x.drawImage(image,(n-iw*k)/2,(n-ih*k)/2,iw*k,ih*k);
    const frame=x.getImageData(0,0,n,n),data=frame.data,cover=new Float32Array(n*n),r=dice(9),raw=new Float32Array(n*n);
    let x0=n,y0=n,x1=0,y1=0;
    for(let i=0;i<n*n;i++){
      cover[i]=soft(.1,.86,data[i*4+3]/255*(255-Math.min(data[i*4+1],data[i*4+2]))/235);raw[i]=r();
      if(cover[i]>.5){const px=i%n,py=Math.floor(i/n);x0=Math.min(x0,px);x1=Math.max(x1,px+1);y0=Math.min(y0,py);y1=Math.max(y1,py+1)}
    }
    if(x1<=x0){x0=y0=0;x1=y1=n}
    const near=blur(cover,n,n,1.8),wide=blur(raw,n,n,30);let low=1,top=0;for(const v of wide){low=Math.min(low,v);top=Math.max(top,v)}
    for(let i=0;i<n*n;i++){
      const rim=Math.min(1,Math.max(0,(1-near[i])*1.5))*.75,dense=.9+.1*(wide[i]-low)/(top-low);
      data[i*4]=162-44*rim;data[i*4+1]=27-13*rim;data[i*4+2]=20-4*rim;data[i*4+3]=255*cover[i]*(dense+(1-dense)*rim);
    }
    x.putImageData(frame,0,0);
    const made={picture:c,x:x0,y:y0,w:x1-x0,h:y1-y0};
    if(inked.size>24)inked.clear();
    inked.set(name,made);
    return made;
  }

  function foil(x,x0,y0,x1,y1){
    const g=x.createLinearGradient(x0,y0,x1,y1);
    FOIL.forEach(([at,color])=>g.addColorStop(at,color));
    return g;
  }
  const tiled=(x,tile,scale)=>{const p=x.createPattern(tile,'repeat');if(p.setTransform)p.setTransform(new DOMMatrix([scale,0,0,scale,0,0]));return p};
  /* corners turned inwards, the Japanese way */
  function corners(x,x0,y0,x1,y1,q){
    x.beginPath();x.moveTo(x0+q,y0);x.lineTo(x1-q,y0);x.arc(x1,y0,q,Math.PI,Math.PI/2,true);x.lineTo(x1,y1-q);x.arc(x1,y1,q,-Math.PI/2,Math.PI,true);
    x.lineTo(x0+q,y1);x.arc(x0,y1,q,0,-Math.PI/2,true);x.lineTo(x0,y0+q);x.arc(x0,y0,q,Math.PI/2,0,true);x.closePath();
  }
  const star=(x,cx,cy,s)=>{
    const k=s*.16;
    x.beginPath();x.moveTo(cx,cy-s);
    x.quadraticCurveTo(cx+k,cy-k,cx+s,cy);x.quadraticCurveTo(cx+k,cy+k,cx,cy+s);
    x.quadraticCurveTo(cx-k,cy+k,cx-s,cy);x.quadraticCurveTo(cx-k,cy-k,cx,cy-s);x.closePath();
  };
  /* a thin rule that swells to a star in the middle */
  function rule(x,cx,y,half,color){
    x.save();x.fillStyle=color;
    [-1,1].forEach(side=>{x.beginPath();x.moveTo(cx+side*13,y-.75);x.lineTo(cx+side*half,y-.15);x.lineTo(cx+side*half,y+.15);x.lineTo(cx+side*13,y+.75);x.closePath();x.fill()});
    star(x,cx,y,6.5);x.fill();x.restore();
  }
  return{canvas,dice,soft,cotton,grain,waves,loadEmblem,ink,foil,tiled,corners,star,rule};
})();

const BookPages=(()=>{
  const A=BookArt,W=800,H=1090,OVER=12,BW=W+OVER,BH=H+OVER*2;
  const INK='#2c1e1a',SOFT='#6f5c50',RED='#701629',LINE='rgba(130,94,44,.34)',X0=86,X1=W-86,MID=W/2,WIDE=X1-X0;
  const SERIF='"Crimson Pro",Georgia,serif',TITLE='Cinzel,"Crimson Pro",Georgia,serif',BRUSH='"Yuji Boku","Shippori Mincho","Hiragino Mincho ProN","Noto Serif JP",serif';
  const CJK=/[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff々]+/;
  /* black leather and gilded page edges, for every book */
  const LEATHER=['#2c2929','#0b0a0b'],GILT=[[0,'#7d5c2c'],[.2,'#d9b878'],[.38,'#f3e2b8'],[.55,'#b88f52'],[.8,'#e6c98f'],[1,'#80602f']];
  const gilt=(x,x0,y0,x1,y1)=>{const g=x.createLinearGradient(x0,y0,x1,y1);GILT.forEach(([at,color])=>g.addColorStop(at,color));return g};

  /* ---------- writing ---------- */
  class Pen{
    constructor(x,log){this.x=x;this.log=log||null}
    /* Japanese parts get the brush, everything else the serif */
    runs(value,o){
      const size=o.size||20,plain=(o.italic?'italic ':'')+(o.weight||400)+' '+size+'px '+(o.face||SERIF),brush='400 '+Math.round(size*(o.face===BRUSH?1:.94)*10)/10+'px '+BRUSH,out=[];
      let rest=String(value);
      while(rest){
        const hit=rest.match(CJK);
        if(!hit){out.push([rest,plain]);break}
        if(hit.index)out.push([rest.slice(0,hit.index),plain]);
        out.push([hit[0],brush]);
        rest=rest.slice(hit.index+hit[0].length);
      }
      return out;
    }
    width(value,o={}){
      const track=o.track||0;let sum=0;
      this.runs(value,o).forEach(([part,font])=>{this.x.font=font;sum+=this.x.measureText(part).width+track*Array.from(part).length});
      return sum-(track&&value?track:0);
    }
    text(value,px,py,o={}){
      value=String(value);
      const x=this.x,width=this.width(value,o),align=o.align||'left',track=o.track||0;
      let at=align==='center'?px-width/2:align==='right'?px-width:px;
      if(this.log&&!o.quiet&&value.trim())this.log.push({t:value,x:at,y:py,s:o.size||20,w:width});
      x.textBaseline='alphabetic';x.textAlign='left';
      const paint=(dx,dy,color)=>{
        let cursor=at;x.fillStyle=color;
        this.runs(value,o).forEach(([part,font])=>{
          x.font=font;
          if(!track){x.fillText(part,cursor+dx,py+dy);cursor+=x.measureText(part).width;return}
          Array.from(part).forEach(letter=>{x.fillText(letter,cursor+dx,py+dy);cursor+=x.measureText(letter).width+track});
        });
      };
      if(o.foil){paint(0,-1.3,'rgba(0,0,0,.6)');paint(0,1.3,'rgba(255,240,215,.13)');paint(0,0,o.color||A.foil(x,at,py-(o.size||20),at+Math.max(260,width),py+90))}
      else paint(0,0,o.color||INK);
      return width;
    }
    fit(value,max,o,least){let size=o.size;while(size>least&&this.width(value,Object.assign({},o,{size}))>max)size-=.5;return size}
    wrap(value,max,o={}){
      const lines=[];let line='';
      String(value).split(/\s+/).filter(Boolean).forEach(word=>{
        const next=line?line+' '+word:word;
        if(this.width(next,o)<=max){line=next;return}
        if(line){lines.push(line);line=''}
        /* a word wider than the line, or Japanese without spaces */
        while(this.width(word,o)>max&&word.length>1){let cut=word.length-1;while(cut>1&&this.width(word.slice(0,cut),o)>max)cut--;lines.push(word.slice(0,cut));word=word.slice(cut)}
        line=word;
      });
      if(line)lines.push(line);
      return lines;
    }
    lines(list,px,py,o,lead){list.forEach((line,index)=>this.text(line,px,py+index*lead,o));return py+(list.length-1)*lead}
    hair(x0,x1,y,color,width){const x=this.x;x.save();x.strokeStyle=color||LINE;x.lineWidth=width||1;x.beginPath();x.moveTo(x0,y);x.lineTo(x1,y);x.stroke();x.restore()}
  }
  const scratch=()=>new Pen(A.canvas(4,4).getContext('2d'));

  /* ---------- paper ---------- */
  const blank=new Map();
  /* pressed into every page, without colour: waves along the head and the foot, wave fans in the corners */
  function emboss(x){
    const m=45,layer=A.canvas(W*1.6,H*1.6),q=layer.getContext('2d');
    q.scale(1.6,1.6);A.corners(q,m,m,W-m,H-m,17);q.clip();
    q.fillStyle=A.tiled(q,A.waves(),.5);q.fillRect(0,0,W,H);
    const fade=q.createLinearGradient(0,m,0,H-m);
    [[0,1],[.13,.28],[.2,0],[.78,0],[.88,.3],[1,1]].forEach(([at,a])=>fade.addColorStop(at,'rgba(0,0,0,'+a+')'));
    q.globalCompositeOperation='destination-in';q.fillStyle=fade;q.fillRect(0,0,W,H);
    x.save();x.globalAlpha=.42;x.drawImage(layer,0,0,W,H);x.restore();
    /* the fans */
    x.save();A.corners(x,m,m,W-m,H-m,17);x.clip();
    [[m,m],[W-m,m],[m,H-m],[W-m,H-m]].forEach(([cx,cy])=>{
      x.fillStyle='#f6efe0';x.beginPath();x.arc(cx,cy,78,0,7);x.fill();
      x.fillStyle=A.tiled(x,A.cotton(),.62);x.fill();
      [30,42,54,66,78].forEach((r,i)=>[[-1,-1,'rgba(255,255,255,.95)'],[1,1,'rgba(120,90,50,.36)'],[0,0,'#f8f1e3']].forEach(([dx,dy,color])=>{x.beginPath();x.arc(cx+dx,cy+dy,r,0,7);x.strokeStyle=color;x.lineWidth=i===4?4.4:3;x.stroke()}));
    });
    x.restore();
  }
  /* side: 'L' or 'R'; the spine is on the inner side */
  function paper(side){
    if(blank.has(side))return blank.get(side);
    const k=1.6,c=A.canvas(W*k,H*k),x=c.getContext('2d');
    x.scale(k,k);
    x.fillStyle='#f6efdf';x.fillRect(0,0,W,H);
    let g=x.createRadialGradient(MID,H*.42,80,MID,H*.46,820);
    g.addColorStop(0,'rgba(255,252,243,.72)');g.addColorStop(.62,'rgba(250,243,228,.2)');g.addColorStop(1,'rgba(214,190,146,.30)');
    x.fillStyle=g;x.fillRect(0,0,W,H);
    x.fillStyle=A.tiled(x,A.cotton(),.62);x.fillRect(0,0,W,H);
    /* a raised border with a gold line inside it */
    const edge=(m,q,width,light,dark)=>{
      [[-1.1,-1.1,light],[1.1,1.1,dark]].forEach(([dx,dy,color])=>{x.save();x.translate(dx,dy);A.corners(x,m,m,W-m,H-m,q);x.strokeStyle=color;x.lineWidth=width;x.stroke();x.restore()});
      A.corners(x,m,m,W-m,H-m,q);x.strokeStyle='#f7f0e1';x.lineWidth=width;x.stroke();
    };
    edge(33,17,6,'rgba(255,255,255,.95)','rgba(126,96,54,.30)');
    emboss(x);
    A.corners(x,45,45,W-45,H-45,17);x.strokeStyle=A.foil(x,0,0,W,H);x.lineWidth=1.5;x.stroke();
    /* the paper dips towards the spine */
    const inner=side==='L'?W:0,sign=side==='L'?-1:1;
    g=x.createLinearGradient(inner,0,inner+sign*150,0);
    [[0,.50],[.06,.30],[.2,.13],[.45,.045],[1,0]].forEach(([at,a])=>g.addColorStop(at,'rgba(70,44,22,'+a+')'));
    x.fillStyle=g;x.fillRect(0,0,W,H);
    g=x.createLinearGradient(inner+sign*70,0,inner+sign*300,0);
    g.addColorStop(0,'rgba(255,253,246,0)');g.addColorStop(.45,'rgba(255,253,246,.32)');g.addColorStop(1,'rgba(255,253,246,0)');
    x.fillStyle=g;x.fillRect(0,0,W,H);
    const outer=side==='L'?0:W;
    g=x.createLinearGradient(outer,0,outer-sign*46,0);g.addColorStop(0,'rgba(110,78,40,.16)');g.addColorStop(1,'rgba(110,78,40,0)');
    x.fillStyle=g;x.fillRect(0,0,W,H);
    blank.set(side,c);
    return c;
  }
  function press(x,tile,cx,cy,size,alpha){if(!tile)return;x.save();x.globalAlpha=alpha;x.drawImage(tile,cx-size/2,cy-size/2,size,size);x.restore()}
  const contain=(image,w,h)=>{const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height,k=Math.min(w/iw,h/ih);return[iw*k,ih*k]};
  function picture(x,image,cx,cy,w,h){if(!image)return;const [iw,ih]=contain(image,w,h);x.imageSmoothingQuality='high';x.drawImage(image,cx-iw/2,cy-ih/2,iw,ih)}

  /* ---------- the portrait: a slim gold ring, a breath of paper, the photo ---------- */
  function portrait(pen,image,cx,cy,R){
    const x=pen.x,disc=(r,fill)=>{x.beginPath();x.arc(cx,cy,r,0,7);x.fillStyle=fill;x.fill()},ring=(r,w,color)=>{x.beginPath();x.arc(cx,cy,r,0,7);x.lineWidth=w;x.strokeStyle=color;x.stroke()};
    const slope=(r,...stops)=>{const g=x.createLinearGradient(cx-r*.72,cy-r*.72,cx+r*.72,cy+r*.72);stops.forEach((color,i)=>g.addColorStop(i/(stops.length-1),color));return g};
    /* a fine line outside, lying flat on the paper */
    ring(R-.6,1.2,slope(R,'#b98d50','#e2c388','#a57c42'));
    /* the ring itself: polished, rounded, with its shadow on the paper */
    const outer=R-9,wide=8.5,inner=outer-wide;
    x.save();x.shadowColor='rgba(58,32,14,.38)';x.shadowBlur=18*pen.k;x.shadowOffsetY=8*pen.k;disc(outer,'#a57c42');x.restore();
    disc(outer,slope(outer,'#f4e2b8','#c89f61','#8f6a37','#c69c5e','#ecd3a0'));
    ring(outer-wide/2,wide*.42,slope(outer,'#fff6de','#e6c88f','#c79f63','#f2dfb2','#fff1cf'));
    ring(outer-.4,.8,'rgba(98,66,26,.45)');ring(inner+.4,.9,'rgba(98,66,26,.55)');
    x.save();x.beginPath();x.arc(cx,cy,inner,0,7);x.clip();
    if(image){
      const iw=image.naturalWidth||image.width,ih=image.naturalHeight||image.height,side=Math.min(iw,ih),sy=ih>iw?Math.min(ih-side,Math.max(0,(ih-side)*.14)):0;
      x.imageSmoothingQuality='high';x.drawImage(image,(iw-side)/2,sy,side,side,cx-inner,cy-inner,inner*2,inner*2);
    }else{
      const back=x.createRadialGradient(cx,cy-30,10,cx,cy,inner);back.addColorStop(0,'#3a2c2e');back.addColorStop(1,'#1b1415');x.fillStyle=back;x.fillRect(cx-inner,cy-inner,inner*2,inner*2);
      pen.text('魔',cx,cy+inner*.34,{size:inner*.98,face:BRUSH,align:'center',color:'rgba(226,193,136,.8)',quiet:true});
    }
    /* the photo lies a little deeper than the ring */
    x.beginPath();x.rect(cx-R*2,cy-R*2,R*4,R*4);x.moveTo(cx+inner,cy);x.arc(cx,cy,inner,0,Math.PI*2,true);x.closePath();x.shadowColor='rgba(20,6,2,.55)';x.shadowBlur=13*pen.k;x.shadowOffsetY=3*pen.k;x.fillStyle='#000';x.fill();
    x.restore();
  }

  /* ---------- parts of a page ---------- */
  const known=decreeKnown,yearOf=value=>{const year=gakuseiYear(known(value));return/^[1-9]年生$/.test(year)?year:known(value)};
  const termOf=value=>known((String(value||'').match(/\d+\s*A\.\s*R\.?/i)||[value])[0]);
  /* a contribution may last several semesters: "21–23 A.R.", "1–2年生" */
  const spanOf=numbers=>{const list=Array.from(new Set(numbers)).sort((a,b)=>a-b),first=list[0],end=list[list.length-1];return list.length<2?String(first):end-first===list.length-1?first+'–'+end:list.join(', ')};
  const termsOf=item=>(item.semesters||[]).length>1?spanOf(item.semesters)+' A.R.':termOf(item.semester);
  const yearsOf=item=>{const years=(String(item.nensei||'').match(/[1-7](?=\s*(?:NENSEI|年生))/gi)||[]).map(Number);return years.length>1?spanOf(years.length===2&&/-/.test(item.nensei)?Array.from({length:Math.abs(years[1]-years[0])+1},(_,step)=>Math.min(...years)+step):years)+'年生':yearOf(item.nensei)};
  const numberOf=value=>Number((String(value||'').match(/\d+/)||[0])[0]);
  function heading(pen,title,line){
    const size=pen.fit(title,WIDE,{size:40,face:TITLE,weight:500},24);
    pen.text(title,MID,118,{size,face:TITLE,weight:500,align:'center',color:RED});
    if(line)pen.text(line,MID,151,{size:21.5,italic:true,align:'center',color:SOFT});
    A.rule(pen.x,MID,line?179:154,180,'#a47c42');
  }
  /* one size for a whole column: the largest at which every entry stays on one line */
  const evenSize=(pen,list,max,o,least)=>list.reduce((size,value)=>Math.min(size,pen.fit(value,max,o,least)),o.size);
  const caption=(pen,value,y)=>{pen.text(value,X0,y,{size:22,face:TITLE,weight:500,color:RED});return y};
  /* figures side by side, thin lines between them */
  function figures(pen,list,y,main){
    const cell=WIDE/list.length,even=evenSize(pen,list.filter((_,index)=>index!==main).map(([,value])=>value||'–'),cell-22,{size:27,weight:700},16);
    list.forEach(([label,value],index)=>{
      const cx=X0+cell*(index+.5),big=index===main,o={size:big?46:even,weight:700};
      if(index){pen.x.save();pen.x.strokeStyle=LINE;pen.x.beginPath();pen.x.moveTo(X0+cell*index,y-26);pen.x.lineTo(X0+cell*index,y+28);pen.x.stroke();pen.x.restore()}
      pen.text(value||'–',cx,y+(big?6:0),Object.assign({},o,{size:big?pen.fit(value||'–',cell-14,o,15):even,align:'center',color:big?RED:INK}));
      pen.text(label,cx,y+(big?34:27),{size:17.5,align:'center',color:SOFT});
    });
  }
  const kanjiMark=(pen,value,cx,y,row)=>{
    const mark=acfParseMark(value);
    if(!mark.kanji){pen.text(known(mark.raw)||'–',cx,y,{size:20,align:'center',color:mark.raw?INK:SOFT});return}
    const o={size:Math.min(mark.kanji.length>1?20:25,row*.78),face:BRUSH},w=pen.width(mark.kanji,o);
    if(mark.letter)pen.text(mark.letter,cx-w/2-3,y,{size:20,align:'right',color:SOFT});
    pen.text(mark.kanji,cx+(mark.letter?w/2+3:0),y+1.5,Object.assign({align:'center',color:RED},o));
  };
  /* subject names: the room beside the scores, and their size on every page of a book */
  const NAMES=270,NAME={size:19.5},subjectSize=(pen,records)=>evenSize(pen,records.flatMap(record=>(record&&Array.isArray(record.subjects)?record.subjects:[]).map(item=>known(item&&item.name)||'–')),NAMES,NAME,17);
  function subjectName(pen,value,base,max,size){
    if(pen.width(value,{size})<=max){pen.text(value,X0,base,{size});return}
    const lines=pen.wrap(value,max,{size}).slice(0,2);pen.lines(lines,X0,base-(lines.length>1?size*.47:0),{size},size*.95);
  }
  function subjectTable(pen,subjects,y,row,size){
    const cols=[[392,'Class 60%'],[463,'Raw exam'],[534,'Exam 40%'],[601,'Score'],[670,'Grade']],head={size:15.5,color:SOFT,align:'center'};
    pen.text('Subject',X0,y,{size:15.5,color:SOFT});
    cols.forEach(([cx,label])=>pen.text(label,cx,y,head));
    pen.hair(X0,X1,y+11,'rgba(112,22,41,.5)',1.2);
    subjects.forEach((subject,index)=>{
      const base=y+11+row*index+row/2+size*.32;
      subjectName(pen,known(subject.name)||'–',base,NAMES,size);
      [[392,subject.nak],[463,subject.rawExam],[534,subject.shiken]].forEach(([cx,value])=>pen.text(known(value)||'–',cx,base,{size,align:'center',color:known(value)?INK:SOFT}));
      pen.text(known(subject.numberMark)||'–',601,base,{size:size+1,weight:700,align:'center'});
      kanjiMark(pen,subject.kanjiMark,670,base,row);
      pen.hair(X0,X1,y+11+row*(index+1),LINE,.9);
    });
    return y+11+row*subjects.length;
  }
  const DEEDS=[['Quidditch','quidditch'],['Combat','combat'],['Quest','quest'],['Shiken','shiken']],WORDING={PARTICIPATED:'Participated',NOT_PARTICIPATED:'Not participated',NOT_ELIGIBLE:'Not eligible'};
  function activities(pen,participation,y){
    caption(pen,'Activities',y);
    const cell=WIDE/4;
    DEEDS.forEach(([label,key],index)=>{
      const code=participation&&participation[key]&&participation[key].code,done=code==='PARTICIPATED',x=pen.x,left=X0+cell*index;
      x.save();x.beginPath();x.arc(left+9,y+29,done?6.5:6,0,7);
      if(done){x.fillStyle=RED;x.fill();x.strokeStyle='#f6efdf';x.lineWidth=1.8;x.beginPath();x.moveTo(left+6,y+29.4);x.lineTo(left+8.3,y+31.6);x.lineTo(left+12.2,y+26.8);x.stroke()}
      else{x.strokeStyle='rgba(111,92,80,.6)';x.lineWidth=1.2;x.stroke()}
      x.restore();
      pen.text(label,left+24,y+35,{size:20,weight:done?700:400,color:done?INK:SOFT});
      pen.text(WORDING[code]||'–',left+24,y+56,{size:16.5,color:SOFT});
    });
    return y+56;
  }
  /* lists: what was earned on the left, its words from the same line on in every list */
  const LEFT=220,BETWEEN=20;
  /* one title: brush and subject on the left, reading on the right */
  function award(pen,item,when){
    const title=decreeTitle(item.title),subject=known(item.achievement)?formatAchievementTitleCase(item.achievement):'',left=LEFT,gap=BETWEEN,right=WIDE-left-gap-when;
    const body={size:19.5},small={size:16.5,italic:true,color:SOFT};
    const kanji=title.kanji,ks=kanji?pen.fit(kanji,left,{size:27,face:BRUSH},17):0;
    const first=kanji?null:pen.wrap(title.reading,left+gap+right,{size:20.5,weight:700});
    const reading=kanji?pen.wrap(title.reading,right,body):[],under=subject?pen.wrap(subject,kanji?left:left+gap+right,small):[];
    const leftHigh=kanji?30+under.length*18:first.length*23+under.length*18,rightHigh=reading.length*22;
    const high=Math.max(leftHigh,rightHigh)+18;
    return{high,draw:(p,y)=>{
      if(kanji){
        p.text(kanji,X0,y+30,{size:ks,face:BRUSH,color:RED});
        p.lines(under,X0,y+50,small,18);
        p.lines(reading,X0+left+gap,y+27,body,22);
      }else{p.lines(first,X0,y+27,{size:20.5,weight:700},23);p.lines(under,X0,y+27+first.length*23-4,small,18)}
      if(when){p.text(yearOf(item.nensei)||'–',X1,y+27,{size:19,align:'right'});p.text(termOf(item.semester)||'–',X1,y+47,{size:16.5,align:'right',color:SOFT})}
      p.hair(X0,X1,y+high,LINE,.9);
    }};
  }
  /* ---------- a full semester: two entries beside each other, a little smaller ---------- */
  const GAP=28,HALF=(WIDE-GAP)/2;
  function awardCell(pen,item,tight){
    const title=decreeTitle(item.title),subject=known(item.achievement)?formatAchievementTitleCase(item.achievement):'',less=tight===2?1:0,body={size:16.5-less},small={size:15-less,italic:true,color:SOFT},plain={size:18-less,weight:700},lead=17-less;
    const ks=title.kanji?pen.fit(title.kanji,HALF,{size:23-less*2,face:BRUSH},15):0,first=title.kanji?[]:pen.wrap(title.reading,HALF,plain),reading=title.kanji?pen.wrap(title.reading,HALF,body):[];
    /* short of room: the subject stands beside the brush letters */
    const beside=Boolean(tight&&title.kanji&&subject&&pen.width(title.kanji,{size:ks,face:BRUSH})+16+pen.width(subject,small)<=HALF),under=subject&&!beside?pen.wrap(subject,HALF,small):[];
    return{high:(title.kanji?26-less*2+reading.length*lead:3+first.length*20)+under.length*15+8-less*2,draw:(p,x0,y)=>{
      let at=y+(title.kanji?24-less*2:20);
      if(title.kanji){
        p.text(title.kanji,x0,at,{size:ks,face:BRUSH,color:RED});
        if(beside)p.text(subject,x0+HALF,at-1,Object.assign({align:'right'},small));
        at+=19-less;p.lines(reading,x0,at,body,lead);at+=reading.length*lead-1;
      }else{p.lines(first,x0,at,plain,20);at+=first.length*20-3}
      p.lines(under,x0,at,small,15);
    }};
  }
  const inPairs=cells=>Array.from({length:Math.ceil(cells.length/2)},(_,row)=>{
    const pair=cells.slice(row*2,row*2+2),high=Math.max(...pair.map(cell=>cell.high));
    return{high,draw:(p,y)=>{pair.forEach((cell,side)=>cell.draw(p,X0+side*(HALF+GAP),y));p.hair(X0,X1,y+high,LINE,.9)}};
  });
  function service(pen,item,when){
    const body={size:19.5},left=LEFT,right=WIDE-left-BETWEEN-when,office=pen.wrap(known(item.officeEvent)||'–',left,{size:20,weight:700}),deed=pen.wrap(known(item.contribution)||'–',right,body),high=Math.max(office.length*22,deed.length*22,40)+16;
    return{high,draw:(p,y)=>{
      p.lines(office,X0,y+26,{size:20,weight:700},22);p.lines(deed,X0+left+BETWEEN,y+26,body,22);
      p.text(yearsOf(item)||'–',X1,y+26,{size:19,align:'right'});p.text(termsOf(item)||'–',X1,y+46,{size:16.5,align:'right',color:SOFT});
      p.hair(X0,X1,y+high,LINE,.9);
    }};
  }
  /* one signature: the hanko, beside it the name, a gold line and the title.
     It is centred in the room from left to left+wide. */
  const SIGN=902,STAMP=92,BESIDE=20,SIGNER={size:21,face:TITLE,weight:500},OFFICE={size:17.5,italic:true};
  /* two lines at most, the longer one below: "Student" over "Affairs Office" */
  function nameLines(pen,name,room,o){
    const words=String(name).split(/\s+/).filter(Boolean),wide=value=>pen.width(value,o);
    if(wide(name)<=room||words.length<2)return pen.wrap(name,room,o);
    const ways=words.slice(1).map((_,at)=>[words.slice(0,at+1).join(' '),words.slice(at+1).join(' ')]).filter(pair=>Math.max(...pair.map(wide))<=room);
    return ways.length?ways.sort((a,b)=>Math.max(...a.map(wide))-Math.max(...b.map(wide))||wide(a[0])-wide(b[0]))[0]:pen.wrap(name,room,o);
  }
  const signerSize=(pen,name,room)=>{let size=SIGNER.size;while(size>13.5&&nameLines(pen,name,room,Object.assign({},SIGNER,{size})).length>2)size-=.5;return size};
  /* how a signature is set: its lines and the width of its words */
  function signerSet(pen,person,room,size){
    const o=Object.assign({},SIGNER,{size}),lines=nameLines(pen,person.name,room,o).slice(0,2),office=Object.assign({},OFFICE,{size:pen.fit(person.title,room,OFFICE,12),color:SOFT});
    return{o,lines,office,text:Math.max(pen.width(person.title,office),...lines.map(line=>pen.width(line,o)))};
  }
  function signer(pen,person,start,cy,{o,lines,office}){
    const x=pen.x,tx=start+(person.image?STAMP+BESIDE:0),lead=o.size*1.2;
    if(person.image){
      const made=A.ink(person.image),k=STAMP/Math.max(made.w,made.h),w=made.w*k,h=made.h*k;
      x.save();x.globalCompositeOperation='multiply';x.globalAlpha=.96;x.imageSmoothingQuality='high';
      x.drawImage(made.picture,made.x,made.y,made.w,made.h,start+(STAMP-w)/2,cy-h/2,w,h);x.restore();
    }
    /* capitals, line and title together stand in the middle of the hanko */
    const caps=o.size*.68,high=caps+(lines.length-1)*lead+14+22,first=cy-high/2+caps,line=first+(lines.length-1)*lead+14;
    pen.lines(lines,tx,first,o,lead);
    pen.hair(tx,tx+44,line,'#b08a4e',1.3);
    pen.text(person.title,tx,line+21,office);
  }
  /* headmaster on the left, student affairs on the right, a thin gold line in the
     middle. Both halves are equally wide; the outer edges stand under the edges of the text above. */
  function signatures(pen,who){
    const x=pen.x,cy=962,pair=[who.headmaster,who.affairs],before=person=>person.image?STAMP+BESIDE:0,most=WIDE/2-18,size=Math.min(...pair.map(person=>signerSize(pen,person.name,most-before(person))));
    const sets=pair.map(person=>signerSet(pen,person,most-before(person),size)),wide=Math.max(...sets.map((set,side)=>before(pair[side])+set.text));
    const g=x.createLinearGradient(0,cy-46,0,cy+46);g.addColorStop(0,'rgba(164,124,66,0)');g.addColorStop(.5,'rgba(164,124,66,.8)');g.addColorStop(1,'rgba(164,124,66,0)');
    x.save();x.fillStyle=g;x.fillRect(MID-.6,cy-46,1.2,92);x.restore();
    pair.forEach((person,side)=>signer(pen,person,side?X1-wide:X0,cy,sets[side]));
  }
  /* one signature on a piece of the page, to look at before it is saved */
  function card(canvas,person){
    const w=344,h=128,k=Math.max(1.5,(canvas.clientWidth||w)/w*Math.min(3,window.devicePixelRatio||1)),x=canvas.getContext('2d'),pen=new Pen(x);
    canvas.width=Math.round(w*k);canvas.height=Math.round(h*k);
    x.setTransform(k,0,0,k,0,0);pen.k=k;x.imageSmoothingQuality='high';
    x.drawImage(paper('L'),160*1.6,470*1.6,w*1.6,h*1.6,0,0,w,h);
    const before=person.image?STAMP+BESIDE:0,room=w-44-before,set=signerSet(pen,person,room,signerSize(pen,person.name,room));
    signer(pen,person,(w-before-set.text)/2,h/2,set);
  }
  const folio=(pen,number)=>pen.text(String(number),MID,1074,{size:16,align:'center',color:'#8a7763'});

  /* ---------- pages ----------
     A page is {name, section, draw(pen, side)}. */
  function identity(student,art,facts,issued){
    return{name:'Student',section:'Student',draw:pen=>{
      const x=pen.x;
      pen.text('魔法所',MID+7,97,{size:29,face:BRUSH,track:14,align:'center',color:RED});
      pen.text('Mahoutokoro Institute of Spirit and Magic',MID,126,{size:20,italic:true,align:'center',color:SOFT});
      portrait(pen,art.photo,MID,340,178);
      const name=known(student.namaLatin)||'–',o={size:40,face:TITLE,weight:500},size=pen.fit(name,WIDE,o,29),one=pen.width(name,Object.assign({},o,{size}))<=WIDE;
      let y=588;
      if(one)pen.text(name,MID,y,Object.assign({},o,{size,align:'center'}));
      else{const lines=pen.wrap(name,WIDE,Object.assign({},o,{size:31}));pen.lines(lines,MID,y-14,Object.assign({},o,{size:31,align:'center'}),35);y+=(lines.length-1)*35-14}
      const kanji=known(student.namaKanji);
      if(kanji){y+=45;pen.text(kanji,MID+3,y,{size:pen.fit(kanji,WIDE,{size:33,face:BRUSH,track:6},20),face:BRUSH,track:6,align:'center',color:RED})}
      y+=31;A.rule(x,MID,y,210,'#a47c42');
      const rows=Math.ceil(facts.length/2),step=rows>2?66:72,top=y+16;
      facts.forEach(([label,value],index)=>{
        const lone=index===facts.length-1&&facts.length%2,cx=lone?MID:MID+(index%2?1:-1)*154,py=top+Math.floor(index/2)*step,v={size:25,weight:700};
        pen.text(label,cx,py+25,{size:17.5,align:'center',color:SOFT});
        pen.text(value,cx,py+52,Object.assign({},v,{size:pen.fit(value,278,v,15),align:'center'}));
        if(index%2){x.save();x.strokeStyle=LINE;x.beginPath();x.moveTo(MID,py+10);x.lineTo(MID,py+58);x.stroke();x.restore()}
      });
      const foot=top+rows*step-8;picture(x,art.crest,MID,(foot+(issued?1006:1040))/2,90,90);
      if(issued)pen.text('Issued '+issued,MID,1025,{size:17,italic:true,align:'center',color:SOFT});
    }};
  }
  /* one semester: scores, activities and the achievements of that semester.
     The first of these arrangements that fits on one page is taken. */
  function semester(record,who,options){
    const pen=scratch(),pages=[],subjects=(Array.isArray(record.subjects)?record.subjects:[]).filter(item=>known(item&&item.name)||known(item&&item.numberMark));
    const earned=(Array.isArray(record.achievements)?record.achievements:[]).filter(item=>known(item&&item.title)||known(item&&item.achievement));
    const term=termOf(record.semesterTitle||record.sheetName)||'–',year=yearOf(record.nenseiLabel),remarks=known(record.remarks),remarkLines=remarks?pen.wrap(remarks,WIDE-96,{size:19.5}):[];
    const stats=[['Average score',known(record.averageNumberMark)],['Grade status',decreeSentence(record.gradeStatus)],['Ranking result',decreeSentence(record.rankingResult)],['Total GP',known(record.totalGp).replace(/\s*GP$/i,'')],['Total FHP',known(record.totalFhp).replace(/\s*FHP$/i,'')]];
    const base=subjects.length>12?30:subjects.length>8?34:44,fits=Math.max(1,Math.floor((SIGN-40-268-70)/30));
    /* ---- arrangements ---- */
    const short=remarkLines.length===1&&pen.width(remarks,{size:18})<=WIDE-250;
    const plan=(rows,row,tight)=>{
      const tail=remarkLines.length&&!(tight&&short)?30+remarkLines.length*23:0,lead=[42,31,28][tight];
      return{rows,row,tight,tail,lead,need:303+11+Math.max(1,subjects.length)*row+[96,90,87][tight]+(rows.length?lead+12+rows.reduce((high,item)=>high+item.high,0):lead+36)+tail};
    };
    const choices=[plan(earned.map(item=>award(pen,item,0)),base,0),...(base>41?[plan(earned.map(item=>award(pen,item,0)),40,0)]:[])];
    if(earned.length)[[0,Math.min(base,34)],[1,Math.min(base,28)],[2,Math.min(base,26)]].forEach(([tight,row])=>choices.push(plan(inPairs(earned.map(item=>awardCell(pen,item,tight))),row,tight)));
    const chosen=subjects.length<=fits&&choices.find(item=>item.need<=SIGN)||choices[Math.min(1,choices.length-1)],{rows,tight,tail,lead}=chosen;
    let row=chosen.row,air=0;
    /* little to show: the lines stand further apart */
    const spare=SIGN-chosen.need;
    if(spare>24&&subjects.length<=fits)air=Math.min(30,(spare-14)/3);
    /* every table of the book has the same letters; only a crowded one goes smaller, as a whole */
    let size=options.size;
    if(row<36){const names=subjects.map(item=>known(item.name)||'–');size=evenSize(pen,names,NAMES,{size:Math.min(size,row<31?18:19)},14.5)}
    /* ---- pages ---- */
    /* more subjects than any semester has had: they go on, too */
    const parts=[];for(let i=0;i<Math.max(1,subjects.length);i+=fits)parts.push(subjects.slice(i,i+fits));
    let sheet=null;
    const turn=()=>{const mine=sheet={draw:[],y:0},more=pages.length;pages.push({name:term,section:options.section||term,record,draw:p=>{heading(p,term+(more?', continued':''),year);mine.draw.forEach(step=>step(p))}});return sheet};
    parts.forEach((part,index)=>{
      turn();
      let y=222;
      if(!index){sheet.draw.push(p=>figures(p,stats,231));y=303}
      const at=y;
      if(part.length)sheet.draw.push(p=>subjectTable(p,part,at,row,size));
      else sheet.draw.push(p=>p.text('No subject is recorded for this semester.',X0,at+24,{size:19.5,italic:true,color:SOFT}));
      sheet.y=y+11+(part.length?row*part.length:36);
    });
    if(sheet.y+40+56+(rows.length?90:0)>SIGN-10-(rows.length?0:tail))turn().y=200;
    const deeds=sheet.y+[40,34,31][tight]+air;
    sheet.draw.push(p=>{
      activities(p,record.participation,deeds);
      if(remarkLines.length&&!tail){const o={size:18},w=p.width(remarks,o);p.text(remarks,X1,deeds,Object.assign({align:'right'},o));p.text('Remarks',X1-w-12,deeds,{size:18,italic:true,align:'right',color:SOFT})}
    });
    sheet.y=deeds+56;
    if(!rows.length){const y=sheet.y+lead+air;sheet.draw.push(p=>{caption(p,'Achievements',y);p.text('No achievement is recorded for this semester.',X0,y+30,{size:19.5,italic:true,color:SOFT})});sheet.y=y+36}
    else{
      let at=sheet.y+lead+air,more=false;
      const open=()=>{const y=at,word=more?', continued':'';sheet.draw.push(p=>{caption(p,'Achievements'+word,y);p.hair(X0,X1,y+12,'rgba(112,22,41,.5)',1.2)});at+=12;more=true};
      /* the last entry stays with the signatures; before that a page may fill up to its foot */
      const limit=index=>index===rows.length-1?SIGN-tail:H-74;
      if(at+12+rows[0].high>limit(0)){turn();at=214}
      open();
      rows.forEach((item,index)=>{
        if(at+item.high>limit(index)){turn();at=214;open()}
        const y=at;sheet.draw.push(p=>item.draw(p,y));at+=item.high;
      });
      sheet.y=at;
    }
    if(tail){
      if(sheet.y+tail>SIGN)turn().y=190;
      const y=sheet.y+36+air*.6;sheet.draw.push(p=>{p.text('Remarks',X0,y,{size:19.5,italic:true,color:SOFT});p.lines(remarkLines,X0+96,y,{size:19.5},23)});sheet.y=y;
    }
    sheet.draw.push(p=>signatures(p,who));
    return pages;
  }
  /* the summary: the scores of every year side by side, signed for the whole book */
  function summary(model,student,who,letters){
    const pen=scratch(),{last,list}=transcriptSubjectRows(model.subjectRows),graduated=Boolean(student.isGraduated),pages=[];
    const mark=value=>formatTranscriptMark(value)||'–',head=graduated?330:310,room=SIGN-19-head,row=list.length*28.4<=room?Math.min(56,room/Math.max(1,list.length)):31,columns=last,cell=Math.min(56,(WIDE-NAMES-8)/columns),start=X1-cell*columns,max=start-X0-10;
    /* all names in one size, the one of the semester pages when there is room for it */
    const size=row>=36?letters:evenSize(pen,list.map(item=>item.name),max,{size:Math.min(letters,18)},14.5);
    const high=item=>Math.max(1,...item.marks.map(marks=>marks.length))>1?row+17*(Math.max(...item.marks.map(marks=>marks.length))-1):row;
    let rest=list.slice();
    do{
      const first=!pages.length,top=first?head:206,mine=[];
      let y=top+11;
      while(rest.length){
        const item=rest[0],h=high(item);
        /* the last page keeps room for the signatures */
        if(y+h>(rest.length===1?SIGN-7:H-74)&&mine.length){
          /* a last page never starts with a single line */
          while(rest.length<3&&mine.length>3){const [moved,,tall]=mine.pop();rest.unshift(moved);y-=tall}
          break;
        }
        mine.push([rest.shift(),y,h]);y+=h;
      }
      const end=!rest.length;
      pages.push({name:'Summary Record',section:'Summary Record',draw:p=>{
        heading(p,'Summary Record','All years'+(graduated?'':' so far')+(first?'':', continued'));
        if(first)figures(p,graduated?[['Study result',mark(model.studyResult)],['Final score',mark(model.finalScore)],['Devoted Student',mark(model.devotedStudentMark)]]:[['Study result',mark(model.studyResult)]],236,graduated?1:0);
        p.text('Subject',X0,top,{size:15.5,color:SOFT});
        for(let year=1;year<=columns;year++)p.text(year+'年生',start+cell*(year-.5),top,{size:17,align:'center',color:SOFT});
        p.hair(X0,X1,top+11,'rgba(112,22,41,.5)',1.2);
        if(first&&!list.length)p.text('No score is recorded.',X0,top+44,{size:19.5,italic:true,color:SOFT});
        mine.forEach(([item,at,h])=>{
          const base=at+row/2+size*.32;
          subjectName(p,item.name,base,max,size);
          item.marks.forEach((marks,year)=>{const cx=start+cell*(year+.5);if(!marks.length)p.text('–',cx,base,{size,align:'center',color:'rgba(111,92,80,.55)'});marks.forEach((value,n)=>p.text(value,cx,base+n*17,{size:marks.length>1?17:size+1,weight:700,align:'center'}))});
          p.hair(X0,X1,at+h,LINE,.9);
        });
        if(end)signatures(p,who)
      }});
    }while(rest.length);
    return pages;
  }
  function devoted(record,art,graduated){
    const filled=Boolean(record&&(known(record.devotedStudentTitle)||known(record.devotedStudentScore)));
    return{name:'Devoted Student',section:'Devoted Student',draw:pen=>{
      heading(pen,'Devoted Student','7年生');
      const x=pen.x,title=filled?known(record.devotedStudentTitle)||'–':graduated?'Not recorded':'Studies in progress',subject=filled&&known(record.devotedStudentSubject),score=filled&&known(record.devotedStudentScore);
      const note=filled||graduated?[]:pen.wrap('This student is still studying, so the record is not complete yet. The Devoted Student work and the final score are added here after graduation.',470,{size:20.5,italic:true});
      const o={size:31,face:TITLE,weight:500},lines=pen.wrap(title,WIDE-30,o),small=lines.length>3?pen.wrap(title,WIDE-30,Object.assign({},o,{size:24})):lines,size=small===lines?31:24,lead=size*1.26,foot=(subject||score?104:note.length?38+note.length*27:20)+small.length*lead;
      const top=208,room=H-92-foot-top-40,cy=top+room/2;
      if(filled&&art.cover){
        const [w,h]=contain(art.cover,WIDE-70,room-24);
        x.save();x.shadowColor='rgba(58,32,14,.45)';x.shadowBlur=24*pen.k;x.shadowOffsetY=10*pen.k;x.fillStyle='#fffaf0';x.fillRect(MID-w/2-11,cy-h/2-11,w+22,h+22);x.restore();
        x.strokeStyle=A.foil(x,MID-w/2,cy-h/2,MID+w/2,cy+h/2);x.lineWidth=2.2;x.strokeRect(MID-w/2-6,cy-h/2-6,w+12,h+12);
        x.imageSmoothingQuality='high';x.drawImage(art.cover,MID-w/2,cy-h/2,w,h);
      }else if(filled){
        pen.text('専',MID,cy+46,{size:132,face:BRUSH,align:'center',color:RED,quiet:true});
      }else{
        /* the frame waits for its picture */
        const h=Math.min(room-40,480),w=h*.7;
        x.save();x.fillStyle='rgba(120,90,50,.05)';A.corners(x,MID-w/2,cy-h/2,MID+w/2,cy+h/2,16);x.fill();
        x.strokeStyle=A.foil(x,MID-w/2,cy-h/2,MID+w/2,cy+h/2);x.lineWidth=1.8;x.stroke();
        A.corners(x,MID-w/2+9,cy-h/2+9,MID+w/2-9,cy+h/2-9,16);x.lineWidth=.8;x.stroke();x.restore();
        pen.text('専',MID,cy+42,{size:118,face:BRUSH,align:'center',color:'rgba(164,124,66,.34)',quiet:true});
      }
      let y=top+room+40+size*.4;
      pen.lines(small,MID,y,Object.assign({},o,{size,align:'center'}),lead);y+=(small.length-1)*lead+30;
      A.rule(x,MID,y,170,'#a47c42');
      pen.lines(note,MID,y+38,{size:20.5,italic:true,align:'center',color:SOFT},27);
      const facts=[['Subject',subject],['Score',score]].filter(([,value])=>value);
      facts.forEach(([label,value],index)=>{const cx=facts.length>1?MID+(index?170:-116):MID,v={size:25,weight:700};pen.text(label,cx,y+36,{size:17.5,align:'center',color:SOFT});pen.text(value,cx,y+64,Object.assign({},v,{size:pen.fit(value,index?200:360,v,15),align:'center',color:index?RED:INK}))});
    }};
  }
  /* everything earned and done, over as many pages as it needs; joined: a short second
     list follows on the last page of the first one instead of starting a new page */
  function registers(lists,joined){
    const amount=list=>list.rows.length+' '+list.unit+(list.rows.length===1?'':'s'),tall=list=>58+list.rows.reduce((sum,item)=>sum+item.high,list.rows.length?0:36);
    const block=(pen,list,y)=>{
      caption(pen,list.title,y);if(list.rows.length)pen.text(amount(list),X1,y,{size:17.5,italic:true,align:'right',color:SOFT});
      y+=12;pen.hair(X0,X1,y,'rgba(112,22,41,.5)',1.2);
      if(!list.rows.length)pen.text(list.none,X0,y+30,{size:19.5,italic:true,color:SOFT});
      list.rows.forEach(item=>{item.draw(pen,y);y+=item.high});
    };
    if(joined&&lists.reduce((sum,list)=>sum+tall(list),190)<=H-90){
      const title=lists.map(list=>list.title).join(' and ');
      return[{name:title,section:title,draw:pen=>{heading(pen,title,'All semesters');let y=232;lists.forEach(list=>{block(pen,list,y);y+=tall(list)})}}];
    }
    const pages=[];let foot=0;
    lists.forEach(list=>{
      const {title,rows}=list;let index=0;
      if(joined&&pages.length&&foot+50+tall(list)-46<=H-90){
        const page=pages[pages.length-1],before=page.draw,at=foot+50;
        page.name+=' and '+title;page.also=title;page.draw=pen=>{before(pen);block(pen,list,at)};
        foot=at+tall(list)-46;return;
      }
      if(!rows.length){pages.push({name:title,section:title,draw:pen=>{heading(pen,title,'All semesters');pen.text(list.none,MID,236,{size:20.5,italic:true,align:'center',color:SOFT})}});foot=260;return}
      while(index<rows.length){
        const first=!index,mine=[];let y=204;
        while(index<rows.length&&(y+rows[index].high<=H-74||!mine.length)){mine.push([rows[index],y]);y+=rows[index].high;index++}
        foot=y;
        pages.push({name:title,section:title,draw:pen=>{
          heading(pen,title,first?amount(list)+' in all':'continued');
          pen.hair(X0,X1,204,'rgba(112,22,41,.5)',1.2);
          mine.forEach(([item,at])=>item.draw(pen,at));
        }});
      }
    });
    return pages;
  }
  const last=()=>({name:'End',section:'',plain:true,draw:()=>{}});

  /* ---------- the book, and one semester of it ---------- */
  const houseOf=student=>letterHouse(student)||'–';
  const pagesOf=(model,item,art,sign,options)=>{const n=numberOf(item.semesterTitle||item.sheetName);return semester(item,sign(n),Object.assign({size:subjectSize(scratch(),model.semesterRecords)},options))};
  /* one semester to show: the profile as it was then, and that semester */
  function single(payload,model,item,art,sign){
    const student=payload.student||{},issued=payload.generatedDateLatin||'';
    return[identity(student,art,[['Gakusei ID',known(student.nomorId)||'–'],['House',houseOf(student)],['Year',yearOf(item.nenseiLabel)||'–'],['Semester',termOf(item.semesterTitle||item.sheetName)||'–']],issued)].concat(pagesOf(model,item,art,sign,{}));
  }
  /* every page in reading order; the first one lies inside the cover */
  function whole(payload,model,art,sign,closing){
    const student=payload.student||{},graduated=Boolean(student.isGraduated),issued=payload.generatedDateLatin||'',pen=scratch();
    const facts=[['Gakusei ID',known(student.nomorId)],['House',houseOf(student)]].concat(graduated?[['Enrolled',known(student.enrollmentDate)],['Graduated',known(student.graduationDate)]]:[['Year',yearOf(student.tingkatKelas)]],[['Date of birth',known(student.tanggalLahir)]]).filter(([,value])=>value);
    const pages=[identity(student,art,facts,issued)];
    model.semesterRecords.forEach(item=>pages.push(...pagesOf(model,item,art,sign,{section:'Semesters'})));
    pages.push(devoted(model.devotedRecord,art,graduated),...summary(model,student,closing,subjectSize(pen,model.semesterRecords)));
    const when=Math.max(84,...model.contributionRows.map(item=>Math.max(pen.width(yearsOf(item),{size:19}),pen.width(termsOf(item),{size:16.5}))+16)),lists=[
      {title:'Achievements',unit:'achievement',none:'No achievement is recorded.',rows:model.achievementRows.map(item=>award(pen,item,when))},
      {title:'Contributions',unit:'contribution',none:'No contribution is recorded.',rows:model.contributionRows.map(item=>service(pen,item,when))}
    ];
    /* on one page, unless that would leave the last page of the book empty */
    const one=registers(lists,true),two=registers(lists,false);
    pages.push(...((pages.length+one.length)%2&&(pages.length+two.length)%2===0?two:one));
    return pages;
  }

  /* ---------- covers ---------- */
  function hide(x,w,h,seed){
    const [light,dark]=LEATHER;
    let g=x.createLinearGradient(0,0,w,h);g.addColorStop(0,light);g.addColorStop(1,dark);
    x.fillStyle=g;x.fillRect(0,0,w,h);
    x.save();x.translate(-seed*37,-seed*53);x.fillStyle=A.tiled(x,A.grain(),.5);x.globalAlpha=.6;x.fillRect(seed*37,seed*53,w,h);x.restore();
    g=x.createRadialGradient(w*.36,h*.2,20,w*.42,h*.3,h*.95);
    g.addColorStop(0,'rgba(255,240,222,.15)');g.addColorStop(.5,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,.42)');
    x.fillStyle=g;x.fillRect(0,0,w,h);
  }
  function edges(x,w,h,spine){
    x.save();x.lineWidth=2;
    x.strokeStyle='rgba(255,236,214,.16)';x.beginPath();x.moveTo(0,1);x.lineTo(w,1);x.stroke();
    x.strokeStyle='rgba(0,0,0,.45)';x.beginPath();x.moveTo(0,h-1);x.lineTo(w,h-1);x.stroke();
    /* the joint where the board folds */
    const at=spine==='left'?0:w,sign=spine==='left'?1:-1,g=x.createLinearGradient(at,0,at+sign*46,0);
    [[0,'rgba(0,0,0,.5)'],[.28,'rgba(0,0,0,.12)'],[.42,'rgba(255,230,210,.08)'],[.6,'rgba(0,0,0,.4)'],[.78,'rgba(255,230,210,.10)'],[1,'rgba(0,0,0,0)']].forEach(([p,c])=>g.addColorStop(p,c));
    x.fillStyle=g;x.fillRect(0,0,w,h);x.restore();
  }
  /* gold tooling: a double line, and wave fans growing out of the corners */
  function tooling(x,x0,y0,x1,y1){
    const gold=A.foil(x,x0,y0,x1,y1);
    const sunk=draw=>{x.save();x.translate(0,-1.2);x.strokeStyle='rgba(0,0,0,.55)';draw();x.restore();x.save();x.translate(0,1.2);x.strokeStyle='rgba(255,238,212,.12)';draw();x.restore();x.strokeStyle=gold;draw()};
    x.save();
    x.lineWidth=3;sunk(()=>{A.corners(x,x0,y0,x1,y1,24);x.stroke()});
    x.lineWidth=1.1;sunk(()=>{A.corners(x,x0+9,y0+9,x1-9,y1-9,24);x.stroke()});
    x.beginPath();x.rect(x0+9,y0+9,x1-x0-18,y1-y0-18);x.clip();
    [[x0,y0],[x1,y0],[x0,y1],[x1,y1]].forEach(([cx,cy])=>[52,66,80,94].forEach((r,i)=>{x.lineWidth=i===3?1.9:1.1;sunk(()=>{x.beginPath();x.arc(cx,cy,r,0,7);x.stroke()})}));
    x.restore();
  }
  function wavesOn(x,w,h,x0,y0,x1,y1,alpha){
    const layer=A.canvas(w,h),q=layer.getContext('2d');
    q.fillStyle=A.tiled(q,A.waves(),.72);q.fillRect(x0,y0,x1-x0,y1-y0);
    const fade=q.createLinearGradient(0,y0,0,y1);fade.addColorStop(0,'rgba(0,0,0,0)');fade.addColorStop(.45,'rgba(0,0,0,.25)');fade.addColorStop(1,'rgba(0,0,0,1)');
    q.globalCompositeOperation='destination-in';q.fillStyle=fade;q.fillRect(0,0,w,h);
    x.save();x.globalAlpha=alpha;x.drawImage(layer,0,0,w,h);x.restore();
  }
  function front(pen,book){
    const x=pen.x,{student,art}=book,x0=86,x1=BW-40,cx=(x0+x1)/2,y0=40,y1=BH-40;
    hide(x,BW,BH,1);wavesOn(x,BW,BH,x0+9,y0+9,x1-9,y1-9,.5);tooling(x,x0,y0,x1,y1);
    pen.text('Mahoutokoro Institute of Spirit and Magic',cx,172,{size:23,italic:true,align:'center',foil:true,quiet:true});
    /* the school badge, set into the leather */
    if(art.logo){x.save();x.shadowColor='rgba(0,0,0,.72)';x.shadowBlur=26*pen.k;x.shadowOffsetY=12*pen.k;picture(x,art.logo,cx,388,370,370);x.restore()}
    const words=book.title.split(' '),half=words.length>2?[words.slice(0,-1).join(' '),words[words.length-1]]:words,max=x1-x0-90,o={size:60,face:TITLE,weight:500};
    const size=Math.min(...half.map(line=>pen.fit(line,max,o,30)));
    pen.text(book.kanji,cx+7,650,{size:35,face:BRUSH,track:14,align:'center',foil:true,quiet:true});
    pen.lines(half,cx,728,Object.assign({},o,{size,align:'center',foil:true}),size*1.12);
    let y=728+size*1.12+42;
    x.save();x.shadowColor='rgba(0,0,0,.6)';x.shadowOffsetY=-1.2*pen.k;A.rule(x,cx,y,150,A.foil(x,cx-150,y-20,cx+150,y+20));x.restore();
    const name=known(student.namaLatin)||'',n={size:29,face:TITLE,weight:500},ns=pen.fit(name,max,n,18);
    pen.text(name,cx,y+56,Object.assign({},n,{size:ns,align:'center',foil:true}));
    if(book.under)pen.text(book.under,cx,y+88,{size:22,italic:true,align:'center',foil:true});
    edges(x,BW,BH,'left');
  }
  function back(pen,book){
    const x=pen.x,x0=40,x1=BW-86,y0=40,y1=BH-40;
    hide(x,BW,BH,5);wavesOn(x,BW,BH,x0+9,y0+9,x1-9,y1-9,.5);tooling(x,x0,y0,x1,y1);
    press(x,book.art.emblem,(x0+x1)/2,BH/2,470,.8);
    edges(x,BW,BH,'right');
  }
  /* the inside of a cover: turned-in leather with a page pasted on */
  function lining(x,side){
    hide(x,BW,BH,side==='L'?3:7);
    x.save();x.strokeStyle=A.foil(x,0,0,BW,BH);x.lineWidth=1.3;x.strokeRect(side==='L'?5:-4,5,BW-1,BH-10);x.restore();
    x.save();x.shadowColor='rgba(0,0,0,.6)';x.shadowBlur=5;x.fillStyle='#e9dfc9';x.fillRect(side==='L'?OVER:0,OVER,W,H);x.restore();
  }
  return{W,H,BW,BH,OVER,Pen,LEATHER,gilt,paper,card,folio,single,whole,last,front,back,lining,numberOf};
})();

/* ---------- the book on screen ---------- */
const BookView=(()=>{
  const P=BookPages,A=BookArt,{W,H,BW,BH,OVER}=P,SHEET_W=1754,SHEET_H=1240,SHUT_W=1000,SHUT_H=1414;
  const calm=window.matchMedia('(prefers-reduced-motion: reduce)');
  let book=null,view=null;

  /* ---------- faces ----------
     Face 0 is the front cover, 1 to N the pages, N+1 the back cover. Leaf k
     carries face 2k in front and 2k+1 behind; the first and the last leaf are
     the boards. "turned" is the number of leaves lying on the left. */
  const count=()=>book.pages.length,leaves=()=>count()/2+1;
  const isBoard=face=>face<=1||face>=count();
  function paintPage(x,k,face,log,ox,oy,pages){
    const page=(pages||book.pages)[face-1],side=face%2?'L':'R',pen=new P.Pen(x,log);
    pen.k=k;
    x.imageSmoothingQuality='high';x.drawImage(P.paper(side),0,0,W,H);
    const from=log?log.length:0;
    page.draw(pen,side);
    if(!page.plain)P.folio(pen,face);
    if(log)for(let i=from;i<log.length;i++){log[i].x+=ox;log[i].y+=oy}
  }
  /* one face, painted at k pixels per unit */
  function paintFace(face,k){
    const board=isBoard(face),w=board?BW:W,h=board?BH:H,c=A.canvas(w*k,h*k),x=c.getContext('2d'),pen=new P.Pen(x);
    x.scale(k,k);pen.k=k;
    if(face===0)P.front(pen,book);
    else if(face===count()+1)P.back(pen,book);
    else if(board){const left=face===1;P.lining(x,left?'L':'R');x.translate(left?OVER:0,OVER);paintPage(x,k,face,null,0,0)}
    else paintPage(x,k,face,null,0,0);
    return c;
  }

  /* ---------- export ----------
     The whole book: the closed book standing upright, one landscape sheet for
     every opening, and last the closed book seen from behind. */
  const openings=()=>count()/2,sheets=()=>openings()+2,isShut=index=>index===0||index===openings()+1,sizeOf=index=>isShut(index)?[SHUT_W,SHUT_H]:[SHEET_W,SHEET_H];
  /* a drawing at k pixels per unit; what it writes is kept in the log at its place */
  function board(w,h,k){const c=A.canvas(w*k,h*k),x=c.getContext('2d');x.scale(k,k);table(x,w,h);return[c,x]}
  /* the closed book: the board, the block of pages and the other board a little below */
  function shut(x,k,front,log,left,top,under){
    const pen=new P.Pen(x,log);pen.k=k;
    x.save();x.shadowColor='rgba(0,0,0,.72)';x.shadowBlur=50*k;x.shadowOffsetY=24*k;x.fillStyle=P.LEATHER[1];x.fillRect(left+(front?5:-5),top+8,BW,BH);x.restore();
    x.fillStyle=P.gilt(x,left,0,left+BW,0);x.fillRect(left+(front?0:4),top+9,BW-4,BH-5);
    const from=log?log.length:0;
    x.save();x.translate(left,top);(front?P.front:P.back)(pen,Object.assign({},book,{under:under||''}));x.restore();
    if(log)for(let i=from;i<log.length;i++){log[i].x+=left;log[i].y+=top}
  }
  function table(x,w,h){
    x.fillStyle='#161011';x.fillRect(0,0,w,h);
    const g=x.createRadialGradient(w/2,h*.44,60,w/2,h*.5,Math.max(w,h)*.64);g.addColorStop(0,'#5a4340');g.addColorStop(.62,'#33261f');g.addColorStop(1,'#171011');
    x.fillStyle=g;x.fillRect(0,0,w,h);
  }
  function pile(x,side,number){
    const sign=side==='L'?-1:1,step=Math.min(1.25,9/Math.max(1,number)),lines=Math.min(number,24);
    for(let i=lines;i>0;i--){x.fillStyle=i%2?'#e9dec6':'#c8b796';x.fillRect(sign>0?W+(i-1)*step:-W-i*step,1.5,step+.3,H-3)}
    if(lines){x.fillStyle='rgba(60,36,16,.35)';x.fillRect(sign>0?W-.4:-W-.4,0,.8,H)}
  }
  /* the book lying open, its spine at cx */
  function opened(x,k,opening,pages,log,cx){
    const top=(SHEET_H-BH)/2,most=pages.length/2;
    x.save();x.shadowColor='rgba(0,0,0,.75)';x.shadowBlur=46*k;x.shadowOffsetY=22*k;x.fillStyle='#120b0c';
    x.fillRect(cx-BW,top,BW*2,BH);x.restore();
    [['L',opening*2-1,cx-BW],['R',opening*2,cx]].forEach(([side,face,left])=>{x.save();x.translate(left,top);P.lining(x,side);x.restore();
      const number=side==='L'?opening-1:most-opening;x.save();x.translate(cx,top+OVER);pile(x,side,number);x.restore();
      const px=side==='L'?cx-W:cx,py=top+OVER;x.save();x.translate(px,py);x.beginPath();x.rect(0,0,W,H);x.clip();paintPage(x,k,face,log,px,py,pages);x.restore()});
    x.fillStyle='rgba(36,16,8,.55)';x.fillRect(cx-.8,top,1.6,BH);
  }
  function sheet(index,k,log){
    const [c,x]=board(...sizeOf(index),k);
    if(isShut(index))shut(x,k,index===0,log,(SHUT_W-BW)/2,(SHUT_H-BH)/2-6);
    else opened(x,k,index,book.pages,log,SHEET_W/2);
    return c;
  }
  /* one semester in one landscape picture: the closed book, and beside it the
     profile with that semester (a very full semester adds a second opening) */
  const EDGE=64,ROOM=58;
  function poster(number,k,log){
    const own=book.singles[number],most=own.pages.length/2,wide=EDGE*2+BW+most*(ROOM+BW*2),most_k=Math.min(k,Math.sqrt(16e6/(wide*SHEET_H))),[c,x]=board(wide,SHEET_H,most_k);
    shut(x,most_k,true,log,EDGE,(SHEET_H-BH)/2,own.term);
    for(let step=0;step<most;step++)opened(x,most_k,step+1,own.pages,log,EDGE+BW+(step+1)*ROOM+(step*2+1)*BW);
    return c;
  }
  /* the sheets of a PDF: the whole book, or the cover, the profile and one semester */
  function sheetsOf(which){
    if(which==='book')return Array.from({length:sheets()},(_,index)=>({size:sizeOf(index),draw:(k,log)=>sheet(index,k,log)}));
    const own=book.singles[which],list=[{size:[SHUT_W,SHUT_H],draw:(k,log)=>{const [c,x]=board(SHUT_W,SHUT_H,k);shut(x,k,true,log,(SHUT_W-BW)/2,(SHUT_H-BH)/2-6,own.term);return c}}];
    for(let step=1;step<=own.pages.length/2;step++)list.push({size:[SHEET_W,SHEET_H],draw:(k,log)=>{const [c,x]=board(SHEET_W,SHEET_H,k);opened(x,k,step,own.pages,log,SHEET_W/2);return c}});
    return list;
  }
  const semesters=()=>book.singles.map(({term,year})=>({term,year}));
  /* the semester on screen, otherwise the latest one */
  function nowSemester(){
    const t=view?view.turned:0,seen=t>0&&t<leaves()?(single()?[t*2-(view.side==='L'?1:0)]:[t*2,t*2-1]):[];
    for(const face of seen){const at=book.singles.findIndex(item=>item.record===book.pages[face-1].record);if(at>=0)return at}
    return book.singles.length-1;
  }

  /* ---------- sound: made here, no files ---------- */
  const Sound=(()=>{
    const KEY='mahoutokoro-book-sound';
    let on=true,audio=null;const kept=new Map();
    try{on=localStorage.getItem(KEY)!=='off'}catch(error){}
    /* dry rustle, small crackles and the leaf coming to rest; boards are lower and heavier */
    function make(rate,kind,seed){
      const r=A.dice(seed),long=kind==='cover'?1.15:.86,n=Math.floor(rate*long),out=new Float32Array(n),board=kind==='cover';
      let low=0,low2=0,mid=0,flutter=.6,aim=.6,crack=0,body=0,thump=0,dull=0;
      const land=board?.80:.60;
      for(let i=0;i<n;i++){
        const t=i/rate,white=r()*2-1;
        if(i%Math.floor(rate/38)===0)aim=.3+r()*.7;
        flutter+=(aim-flutter)*.0035;
        const sweep=Math.exp(-(((t-.17)/.085)**2))*.85+Math.exp(-(((t-.40)/.11)**2))*.5+Math.exp(-(((t-land)/.030)**2))*.55;
        const open=(.17+.27*Math.min(1,t/.19)*(1-Math.min(1,Math.max(0,t-.28)/.5)))*(board?.62:1);
        low+=(white-low)*open;low2+=(low-low2)*open;mid+=(low2-mid)*(board?.02:.05);
        if(!board&&r()<sweep*.009)crack=(r()*2-1)*(.4+r()*.6);
        crack*=.86;
        const air=(low2-mid)*(sweep+(board?Math.exp(-(((t-.60)/.14)**2))*.6:0))*flutter;
        const hit=Math.max(0,t-land),knock=hit>0?Math.exp(-hit*(board?26:46)):0;
        body+=(white-body)*(board?.028:.075);dull+=(body-dull)*.5;
        thump=dull*knock*(board?4.2:1.7)*Math.min(1,hit*420);
        out[i]=air*(board?.95:1.25)+crack*.11+thump;
      }
      let peak=0;for(let i=0;i<n;i++)peak=Math.max(peak,Math.abs(out[i]));
      const gain=(board?.62:.5)/(peak||1),tail=Math.floor(rate*.05);
      for(let i=0;i<n;i++)out[i]*=gain*Math.min(1,(n-i)/tail)*Math.min(1,i/60);
      return out;
    }
    function wake(){
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return null;
      if(!audio){try{audio=new Audio()}catch(error){return null}}
      if(audio.state!=='running')audio.resume().catch(()=>{});
      return audio;
    }
    function play(kind,speed){
      if(!on)return;
      try{
        if(!wake())return;
        /* phones only allow sound after a touch has ended; a late sound would be a wrong one */
        if(audio.state!=='running'){const asked=performance.now();audio.resume().then(()=>{if(performance.now()-asked<140)play(kind,speed)}).catch(()=>{});return}
        const key=kind+(kind==='cover'?Math.floor(Math.random()*2):Math.floor(Math.random()*4));
        if(!kept.has(key)){const data=make(audio.sampleRate,kind,key.charCodeAt(0)*31+key.charCodeAt(key.length-1)*7),buffer=audio.createBuffer(1,data.length,audio.sampleRate);buffer.getChannelData(0).set(data);kept.set(key,buffer)}
        const source=audio.createBufferSource(),gain=audio.createGain();
        source.buffer=kept.get(key);source.playbackRate.value=(speed||1)*(.95+Math.random()*.1);gain.gain.value=.55;
        source.connect(gain);gain.connect(audio.destination);source.start();
      }catch(error){}
    }
    return{play,wake:()=>{if(on)wake()},isOn:()=>on,make,toggle(){on=!on;try{localStorage.setItem(KEY,on?'on':'off')}catch(error){}if(on)play('page');return on}};
  })();

  /* ---------- drawing the scene ---------- */
  const faces=new Map();
  let shadowSprite=null;
  const quality=()=>Math.min(view.phone?2.2:2.6,Math.max(.8,Math.ceil(view.scale*view.dpr*1.04*5)/5));
  function face(index,k){
    const kept=faces.get(index);
    if(kept&&(kept.k===k||!k)){kept.at=view.clock++;return kept}
    const made={canvas:paintFace(index,k||quality()),k:k||quality(),at:view.clock++};
    faces.set(index,made);
    return made;
  }
  function trim(keep){
    const most=view.phone?7:11,list=Array.from(faces.entries()).filter(([index])=>!keep.includes(index)).sort((a,b)=>a[1].at-b[1].at);
    while(faces.size>most&&list.length){const [index,item]=list.shift();item.canvas.width=item.canvas.height=1;faces.delete(index)}
  }
  function linings(side){
    const key='lining'+side;
    if(!view.linings[key]){const c=A.canvas(BW,BH);P.lining(c.getContext('2d'),side);view.linings[key]=c}
    return view.linings[key];
  }
  function underBook(x,x0,x1,alpha){
    if(!shadowSprite){
      shadowSprite=A.canvas(256,256);const q=shadowSprite.getContext('2d');
      q.shadowColor='rgba(0,0,0,1)';q.shadowBlur=30;q.shadowOffsetX=1000;q.fillStyle='#000';q.fillRect(48-1000,48,160,160);
    }
    const w=x1-x0,mx=w*48/160,my=BH*48/160;
    x.save();x.globalAlpha=alpha;x.drawImage(shadowSprite,x0-mx,-OVER-my+26,w+mx*2,BH+my*2);x.restore();
  }
  /* what lies on one side; nothing when the index is outside the book */
  function lay(x,side,index,number,k){
    if(index<0||index>count()+1)return;
    const left=side==='L',image=face(index,k).canvas;
    if(index===0||index===count()+1){
      /* closed: the block of pages and the other board show a little below */
      const s=left?-1:1;
      x.fillStyle=P.LEATHER[1];x.fillRect(left?-BW-5:5,-OVER+7,BW,BH);
      x.fillStyle=P.gilt(x,left?-BW:0,0,left?0:BW,0);x.fillRect(left?-BW+4:0,-OVER+8,BW-4,BH-6);
      x.drawImage(image,left?-BW:0,-OVER,BW,BH);
      x.fillStyle='rgba(255,236,214,.10)';x.fillRect(left?-BW:BW-1.2,-OVER,1.2,BH);
      return s;
    }
    if(isBoard(index)){x.drawImage(image,left?-BW:0,-OVER,BW,BH);if(number>0)pile(x,side,number);return}
    x.drawImage(linings(side),left?-BW:0,-OVER,BW,BH);
    pile(x,side,number);
    x.drawImage(image,left?-W:0,0,W,H);
  }

  /* the turning leaf, as a curve seen from above: p from 0 (right) to 1 (left) */
  let SLICES=160;
  function curve(p,stiff,length){
    const X=[0],Z=[0],T=[],ds=length/SLICES,wave=Math.sin(2*Math.PI*p),lift=p<.5?1.18*wave:.92*wave,belly=.34*Math.sin(Math.PI*p);
    for(let i=0;i<SLICES;i++){
      const s=(i+.5)/SLICES,angle=stiff?Math.PI*p:Math.min(Math.PI,Math.max(0,Math.PI*p+lift*(s-.40)*1.55+belly*Math.cos(Math.PI*s)));
      T.push(angle);X.push(X[i]+Math.cos(angle)*ds);Z.push(Z[i]+Math.sin(angle)*ds);
    }
    return{X,Z,T};
  }
  const FAR=4000;
  /* dev: from book units to whole pixels of the canvas, so that no two strips overlap */
  function leaf(x,flight,dev){
    /* strips of about two pixels: no steps along the upper edge */
    SLICES=Math.min(260,Math.max(90,Math.ceil(W*dev.k/2.2)));
    const p=flight.p,stiff=flight.stiff,length=stiff?BW:W,top=stiff?-OVER:0,high=stiff?BH:H,mid=H/2,{X,Z,T}=curve(p,stiff,length);
    const px=[],pk=[];X.forEach((value,i)=>{const k=FAR/(FAR-Z[i]);pk.push(k);px.push(value*k)});
    const tall=Math.max(...Z),right=Math.max(0,...X),left=Math.min(0,...X);
    /* its shadow on the pages below */
    const cast=(from,to,alpha)=>{if(Math.abs(to-from)<1)return;const g=x.createLinearGradient(from,0,to,0);g.addColorStop(0,'rgba(38,18,8,'+alpha+')');g.addColorStop(.35,'rgba(38,18,8,'+alpha*.5+')');g.addColorStop(1,'rgba(38,18,8,0)');x.fillStyle=g;x.fillRect(Math.min(from,to),0,Math.abs(to-from),H)};
    const deep=Math.min(1,tall/420);
    if(flight.hasRight){x.fillStyle='rgba(38,18,8,'+.20*deep+')';x.fillRect(0,0,Math.min(W,right),H);cast(Math.min(W,right),Math.min(W,right+tall*.42+16),.34*deep)}
    if(flight.hasLeft&&left<0){x.fillStyle='rgba(38,18,8,'+.20*deep+')';x.fillRect(Math.max(-W,left),0,-Math.max(-W,left),H);cast(Math.max(-W,left),Math.max(-W,left-tall*.36-16),.32*deep)}
    const order=T.map((_,i)=>i).sort((a,b)=>Z[a]+Z[a+1]-Z[b]-Z[b+1]),front=face(flight.front).canvas,behind=face(flight.back).canvas;
    x.save();x.setTransform(1,0,0,1,0,0);
    order.forEach(i=>{
      const a=Math.round(dev.x(px[i])),b=Math.round(dev.x(px[i+1])),wide=Math.abs(b-a);
      if(!wide)return;
      const k=(pk[i]+pk[i+1])/2,y=dev.y((top-mid)*k+mid),h=high*k*dev.k,shows=b>a,image=shows?front:behind,part=image.width/SLICES,sx=shows?i*part:image.width-(i+1)*part,at=Math.min(a,b);
      x.drawImage(image,sx,0,part,image.height,at,y,wide,h);
      /* light from the upper left */
      const angle=T[i],lit=shows?.94*Math.cos(angle)+.34*Math.sin(angle):-.94*Math.cos(angle)-.34*Math.sin(angle),shade=lit/.94;
      if(shade<.995){x.fillStyle='rgba(34,18,10,'+Math.min(.62,(1-shade)*.52)+')';x.fillRect(at,y,wide,h)}
      else if(shade>1.004){x.fillStyle='rgba(255,250,238,'+Math.min(.22,(shade-1)*.7)+')';x.fillRect(at,y,wide,h)}
    });
    x.restore();
    /* the free edge */
    const k=pk[SLICES],y=(top-mid)*k+mid,edge=px[SLICES],thick=stiff?9*Math.sin(Math.PI*p)*k:1;
    if(stiff){x.fillStyle=P.LEATHER[0];x.fillRect(edge-(p<.5?0:thick),y,thick,high*k);x.fillStyle='rgba(255,230,205,.16)';x.fillRect(edge-(p<.5?0:thick),y,Math.max(.8,thick*.3),high*k)}
    else{x.fillStyle='rgba(255,252,244,.8)';x.fillRect(edge-.5,y,1,high*k)}
  }

  function draw(){
    if(!view)return;
    const x=view.x,{cw,ch,dpr}=view,flight=view.flight,k=flight?0:quality(),scale=view.scale*(flight?1-(flight.stiff?.09:.035)*Math.sin(Math.PI*flight.p):1),ox=(cw/2-view.camera.x*scale)*dpr,oy=(ch/2-view.camera.y*scale)*dpr;
    x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,view.canvas.width,view.canvas.height);
    x.setTransform(scale*dpr,0,0,scale*dpr,ox,oy);
    x.imageSmoothingEnabled=true;x.imageSmoothingQuality=flight?'medium':'high';
    const all=leaves();
    if(flight){
      const first=flight.low===0,last=flight.high===all;
      underBook(x,first?-BW*flight.p*flight.p:-BW,last?BW*(1-flight.p)*(1-flight.p):BW,.8);
      if(!first)lay(x,'L',flight.low*2-1,flight.low-1);
      if(!last)lay(x,'R',flight.high*2,all-flight.high-1);
      flight.hasLeft=!first;flight.hasRight=!last;
      leaf(x,flight,{k:scale*dpr,x:value=>value*scale*dpr+ox,y:value=>value*scale*dpr+oy});
    }else{
      const t=view.turned;
      underBook(x,t===0?0:-BW,t===all?0:BW,.8);
      if(t>0)lay(x,'L',t*2-1,t-1,k);
      if(t<all)lay(x,'R',t*2,all-t-1,k);
      if(t>0&&t<all){x.fillStyle='rgba(36,16,8,.5)';x.fillRect(-.8,-OVER,1.6,BH)}
      trim([t*2-1,t*2]);
      if(view.fade>0){x.setTransform(1,0,0,1,0,0);x.fillStyle='rgba(18,14,15,'+view.fade+')';x.fillRect(0,0,view.canvas.width,view.canvas.height)}
    }
  }
  let frame=0;
  const redraw=()=>{if(!frame&&view)frame=requestAnimationFrame(()=>{frame=0;draw()})};
  /* the neighbours are painted while nobody waits, so that a leaf turns at once */
  let idle=0;
  function prepare(){
    clearTimeout(idle);
    if(!view||view.flight)return;
    const t=view.turned,k=quality(),wanted=[t*2+1,t*2+2,t*2-2,t*2-3].filter(index=>index>=0&&index<=count()+1&&!(faces.get(index)&&faces.get(index).k===k));
    if(!wanted.length)return;
    idle=setTimeout(()=>{if(!view||view.flight||view.held)return;face(wanted[0],k);trim([t*2-1,t*2,t*2+1,t*2+2,t*2-2,t*2-3]);prepare()},60);
  }

  /* ---------- where we look ---------- */
  const single=()=>view.single;
  function rest(){
    const all=leaves(),t=view.turned;
    return t===0?BW/2:t===all?-BW/2:single()?(view.side==='L'?-1:1)*(BW/2+(view.phone?0:0)):0;
  }
  function measure(){
    const box=view.stage.getBoundingClientRect(),cw=Math.max(200,box.width),ch=Math.max(200,box.height);
    view.cw=cw;view.ch=ch;view.phone=PhoneApp.isPhone();view.dpr=Math.min(window.devicePixelRatio||1,view.phone?2.5:2);
    const mx=view.phone?12:46,my=view.phone?16:34,two=Math.min(cw/(BW*2+mx*2),ch/(BH+my*2)),one=Math.min(cw/(BW+mx*2),ch/(BH+my*2));
    view.single=two*W<330&&one>two*1.2;
    view.fit=view.single?one:two;
    const w=Math.round(cw*view.dpr),h=Math.round(ch*view.dpr);
    if(view.canvas.width!==w||view.canvas.height!==h){view.canvas.width=w;view.canvas.height=h}
    view.scale=view.fit*view.zoom;
  }
  function clampCamera(){
    const home=rest();
    if(view.zoom<=1.001){view.zoom=1;view.camera.x=home;view.camera.y=H/2;view.scale=view.fit;return}
    const t=view.turned,all=leaves(),spanX=t===0||t===all||single()?BW/2:BW,seenX=view.cw/2/view.scale,seenY=view.ch/2/view.scale,rx=Math.max(0,spanX+24-seenX),ry=Math.max(0,BH/2+24-seenY);
    view.camera.x=Math.min(home+rx,Math.max(home-rx,view.camera.x));view.camera.y=Math.min(H/2+ry,Math.max(H/2-ry,view.camera.y));
  }
  /* zoom around a point of the screen */
  function zoomTo(value,sx,sy){
    if(!view||view.flight)return;
    const next=Math.min(view.phone?4:3,Math.max(1,value)),ux=(sx-view.cw/2)/view.scale+view.camera.x,uy=(sy-view.ch/2)/view.scale+view.camera.y;
    view.zoom=next;view.scale=view.fit*next;
    view.camera.x=ux-(sx-view.cw/2)/view.scale;view.camera.y=uy-(sy-view.ch/2)/view.scale;
    clampCamera();bar();redraw();settle();
  }
  let settling=0;
  /* sharp again once the fingers rest; meanwhile the picture that is there is stretched */
  function settle(){clearTimeout(settling);view.held=true;settling=setTimeout(()=>{if(view){view.held=false;redraw();prepare()}},160)}

  /* ---------- turning ---------- */
  const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2,out=t=>1-Math.pow(1-t,3);
  function run(ms,step,shape,done){
    const token={},from=performance.now();
    view.motion=token;
    const tick=now=>{
      if(!view||view.motion!==token)return;
      const t=Math.min(1,Math.max(0,(now-from)/ms));
      step(shape(t));draw();
      if(t<1)requestAnimationFrame(tick);else{view.motion=null;done&&done()}
    };
    requestAnimationFrame(tick);
  }
  /* a leaf, or a whole bunch, between two states of the book */
  function lift(from,to){
    const low=Math.min(from,to),high=Math.max(from,to),all=leaves();
    return{low,high,from,to,front:low*2,back:high*2-1,stiff:low===0||high===all,p:from<to?0:1};
  }
  const sideAfter=(from,to)=>to>from?'L':'R';
  function follow(flight,start,end){const way=flight.from<flight.to?flight.p:1-flight.p;view.camera.x=start+(end-start)*way}
  function fly(flight,then,quick){
    const target=flight.to>flight.from?1:0,begin=flight.p,way=Math.abs(target-begin),startX=flight.startX,endX=flight.endX;
    if(flight.sound!==true){Sound.play(flight.stiff?'cover':'page',quick?1.25:1);flight.sound=true}
    run(Math.max(170,(flight.stiff?980:quick?430:760)*Math.sqrt(way)),e=>{flight.p=begin+(target-begin)*e;follow(flight,startX,endX)},begin===0||begin===1?ease:out,()=>{land(flight.to,flight.from);then&&then()});
  }
  function land(to,from){
    view.flight=null;view.turned=to;view.side=sideAfter(from,to);view.camera.x=rest();view.camera.y=H/2;
    bar();draw();prepare();
  }
  function begin(from,to){
    const flight=lift(from,to);
    clearTimeout(idle);
    view.zoom=1;view.scale=view.fit;view.camera.y=H/2;
    flight.startX=view.camera.x=rest();
    const turned=view.turned,side=view.side;view.turned=to;view.side=sideAfter(from,to);flight.endX=rest();view.turned=turned;view.side=side;
    const k=quality();[flight.front,flight.back,flight.low*2-1,flight.high*2].forEach(index=>{if(index>=0&&index<=count()+1&&!faces.has(index))face(index,k)});
    view.flight=flight;
    return flight;
  }
  function turnTo(to,then,quick){
    if(!view||view.flight||view.motion||to===view.turned||to<0||to>leaves())return;
    if(calm.matches){
      run(120,e=>{view.fade=e},e=>e,()=>{const from=view.turned;view.turned=to;view.side=sideAfter(from,to);view.zoom=1;view.scale=view.fit;view.camera.x=rest();view.camera.y=H/2;Sound.play(to===0||from===0?'cover':'page');bar();run(140,e=>{view.fade=1-e},e=>e,()=>{view.fade=0;draw();prepare();then&&then()})});
      return;
    }
    fly(begin(view.turned,to),then,quick);
  }
  /* on an upright phone the two pages of a spread come one after the other */
  function slide(side){
    const from=view.camera.x;view.side=side;view.zoom=1;view.scale=view.fit;const to=rest();view.camera.y=H/2;
    bar();
    if(calm.matches){view.camera.x=to;draw();return}
    run(300,e=>{view.camera.x=from+(to-from)*e},out,()=>prepare());
  }
  function next(){
    if(!view||view.flight||view.motion)return;
    if(single()&&view.turned>0&&view.turned<leaves()&&view.side==='L')slide('R');
    else if(view.turned<leaves())turnTo(view.turned+1);
  }
  function previous(){
    if(!view||view.flight||view.motion)return;
    if(single()&&view.turned>0&&view.turned<leaves()&&view.side==='R')slide('L');
    else if(view.turned>0)turnTo(view.turned-1);
  }
  /* to the page with this number, opening the cover first when it is closed */
  function goTo(number){
    const to=number<=0?0:number>count()?leaves():Math.ceil(number/2),side=number%2?'L':'R',all=leaves();
    const arrive=()=>{if(view&&single()&&view.turned===to&&to>0&&to<all&&view.side!==side)slide(side)};
    if(!view||to===view.turned){arrive();return}
    if(view.turned===0&&to>1)turnTo(1,()=>turnTo(to,arrive,true),true);
    else if(view.turned===all&&to<all-1)turnTo(all-1,()=>turnTo(to,arrive,true),true);
    else if(to===0&&view.turned>1)turnTo(1,()=>turnTo(0),true);
    else if(to===all&&view.turned<all-1)turnTo(all-1,()=>turnTo(all),true);
    else turnTo(to,arrive);
  }

  /* ---------- the bar below ---------- */
  function where(){
    const t=view.turned,all=leaves(),total=count();
    if(t===0)return'Cover';
    if(t===all)return'Back cover';
    return single()?'Page '+(t*2-(view.side==='L'?1:0))+' of '+total:'Pages '+(t*2-1)+'–'+t*2+' of '+total;
  }
  function chapters(){
    const list=[['Cover',0]];
    book.pages.forEach((page,index)=>{if(page.section&&list[list.length-1][0]!==page.section)list.push([page.section,index+1]);if(page.also)list.push([page.also,index+1])});
    return list;
  }
  function bar(){
    if(!view)return;
    /* told once, and only where it does not lie on the book */
    if(view.hint&&(view.turned>0||view.zoom>1.001||view.phone&&(view.ch-BH*view.fit)/2<36))view.hint.classList.add('is-gone');
    const t=view.turned,all=leaves(),seen=t===0?0:t===all?count()+1:single()?t*2-(view.side==='L'?1:0):t*2-1,list=chapters();
    view.label.textContent=where();
    let now=0;list.forEach(([,number],index)=>{if(number<=seen+(single()||t===0||t===all?0:1))now=index});
    view.select.value=String(list[now][1]);
    view.prev.disabled=t===0;view.next.disabled=t===all;
    view.out.disabled=view.zoom<=1.001;view.into.disabled=view.zoom>=(view.phone?4:3)-.001;
    view.sound.setAttribute('aria-pressed',String(Sound.isOn()));view.sound.setAttribute('aria-label',Sound.isOn()?'Turn page sound off':'Turn page sound on');
    /* the same words for screen readers */
    const log=[],pen=new P.Pen(A.canvas(4,4).getContext('2d'),log);pen.k=1;
    if(t===0)log.push({t:book.title+', '+(decreeKnown(book.student.namaLatin)||'')});
    else(t===all?[]:single()?[seen]:[t*2-1,t*2]).forEach(number=>book.pages[number-1].draw(pen));
    view.words.textContent=log.map(item=>item.t).join(', ');
    view.stage.classList.toggle('is-zoomed',view.zoom>1.001);
  }

  /* ---------- hands ---------- */
  function hands(){
    const stage=view.stage,points=new Map();let start=null,gap=0,tap=0,tapAt=0;
    const spot=event=>{const box=stage.getBoundingClientRect();return[event.clientX-box.left,event.clientY-box.top]};
    const spread=()=>{const [a,b]=Array.from(points.values());return Math.hypot(a[0]-b[0],a[1]-b[1])||1};
    stage.addEventListener('pointerdown',event=>{
      if(event.button)return;
      const at=spot(event);points.set(event.pointerId,at);
      try{stage.setPointerCapture(event.pointerId)}catch(error){}
      if(points.size===2){if(start&&start.flight)drop(true);gap=spread();start=null;return}
      if(points.size===1&&!view.flight&&!view.motion)start={x:at[0],y:at[1],lastX:at[0],lastY:at[1],time:event.timeStamp,moved:false,flight:null,speed:0,at:event.timeStamp,touch:event.pointerType!=='mouse'};
    });
    stage.addEventListener('pointermove',event=>{
      if(!points.has(event.pointerId))return;
      const at=spot(event);points.set(event.pointerId,at);
      if(points.size===2){const now=spread(),[a,b]=Array.from(points.values());zoomTo(view.zoom*now/gap,(a[0]+b[0])/2,(a[1]+b[1])/2);gap=now;return}
      if(!start)return;
      const dx=at[0]-start.x,dy=at[1]-start.y,dt=Math.max(1,event.timeStamp-start.at);
      start.speed=start.speed*.6+(at[0]-start.lastX)/dt*.4;start.at=event.timeStamp;
      if(view.zoom>1.001){
        if(Math.hypot(dx,dy)>4)start.moved=true;
        view.camera.x-=(at[0]-start.lastX)/view.scale;view.camera.y-=(at[1]-start.lastY)/view.scale;clampCamera();redraw();
      }else if(!start.moved&&Math.hypot(dx,dy)>7)drag(dx,dy);
      if(start.flight)hold(at[0],dx);
      else if(start.slide)view.camera.x=start.home-Math.max(-1,Math.min(1,dx/view.cw*1.05))*BW,redraw();
      start.lastX=at[0];start.lastY=at[1];
    });
    function drag(dx){
      start.moved=true;
      const forward=dx<0,all=leaves(),t=view.turned,middle=single()&&t>0&&t<all;
      if(calm.matches){start.jump=forward?'next':'previous';return}
      if(middle&&(forward?view.side==='L':view.side==='R')){start.slide=forward?'R':'L';start.home=view.camera.x;return}
      if(forward?t>=all:t<=0)return;
      start.flight=begin(t,forward?t+1:t-1);start.forward=forward;
      const unit=Math.max(-.98,Math.min(.98,((start.x-view.cw/2)/view.scale+view.camera.x)/(start.flight.stiff?BW:W)));
      start.grip=Math.acos(unit)/Math.PI;
    }
    function hold(x,dx){
      const flight=start.flight;let p;
      if(single()||flight.stiff&&(flight.low===0||flight.high===leaves()))p=Math.min(1,Math.max(0,Math.abs(dx)/(Math.min(view.cw,BW*view.scale*1.6)*.95)))*((start.forward?dx<0:dx>0)?1:0),p=start.forward?p:1-p;
      else{
        const now=Math.acos(Math.max(-1,Math.min(1,((x-view.cw/2)/view.scale+view.camera.x)/W)))/Math.PI;
        p=start.forward?(now-start.grip)/Math.max(.05,1-start.grip):now/Math.max(.05,start.grip);
      }
      flight.p=Math.min(1,Math.max(0,p));
      if(!flight.sound&&(start.forward?flight.p:1-flight.p)>.14){flight.sound=true;Sound.play(flight.stiff?'cover':'page')}
      follow(flight,flight.startX,flight.endX);redraw();
    }
    /* let go: on to the other side, or back */
    function drop(back){
      const flight=start.flight,done=start.forward?flight.p:1-flight.p,quick=start.forward?start.speed<-.35:start.speed>.35;
      start.flight=null;
      if(!back&&(done>.42||quick&&done>.04)){fly(flight);return}
      const from=flight.p,home=start.forward?0:1;
      run(Math.max(140,420*Math.abs(home-from)),e=>{flight.p=from+(home-from)*e;follow(flight,flight.startX,flight.endX)},out,()=>{view.flight=null;view.camera.x=rest();draw();prepare()});
    }
    const release=event=>{
      if(!points.delete(event.pointerId))return;
      if(points.size){gap=points.size===2?spread():0;return}
      const mine=start;
      if(!mine)return;
      if(mine.flight){drop(event.type==='pointercancel');start=null;return}
      start=null;
      if(mine.slide){
        const far=Math.abs(mine.lastX-mine.x)/view.cw,quick=mine.slide==='R'?mine.speed<-.3:mine.speed>.3;
        slide(event.type!=='pointercancel'&&(far>.28||quick)?mine.slide:view.side);return;
      }
      if(mine.jump){mine.jump==='next'?next():previous();return}
      if(event.type==='pointercancel'||mine.moved)return;
      /* a tap: the right half turns on, the left half back; twice zooms */
      const turn=()=>{if(view&&view.zoom<=1.001)(mine.x>=view.cw/2?next:previous)()};
      if(!mine.touch){turn();return}
      if(tap&&event.timeStamp-tapAt<300){clearTimeout(tap);tap=0;const target=view.zoom>1.001?1:view.phone?2.2:1.8;glide(target,mine.x,mine.y);return}
      tapAt=event.timeStamp;tap=setTimeout(()=>{tap=0;turn()},240);
    };
    ['pointerup','pointercancel'].forEach(name=>stage.addEventListener(name,release));
    ['pointerup','touchend'].forEach(name=>stage.addEventListener(name,()=>Sound.wake()));
    stage.addEventListener('wheel',event=>{event.preventDefault();const [x,y]=spot(event);zoomTo(view.zoom*Math.exp(-event.deltaY*(event.ctrlKey?.01:.0016)),x,y)},{passive:false});
    stage.addEventListener('keydown',event=>{
      const act={ArrowRight:next,PageDown:next,' ':next,ArrowLeft:previous,PageUp:previous,Home:()=>goTo(0),End:()=>goTo(count()+1),'+':()=>glide(view.zoom*1.4),'=':()=>glide(view.zoom*1.4),'-':()=>glide(view.zoom/1.4)}[event.key];
      if(!act)return;
      event.preventDefault();act();
    });
  }
  function glide(value,sx,sy){
    if(!view||view.flight||view.motion)return;
    const from=view.zoom,to=Math.min(view.phone?4:3,Math.max(1,value)),x=sx==null?view.cw/2:sx,y=sy==null?view.ch/2:sy;
    if(calm.matches){zoomTo(to,x,y);return}
    run(240,e=>zoomTo(from+(to-from)*e,x,y),out,()=>{zoomTo(to,x,y)});
  }

  /* ---------- opening and closing ---------- */
  function open(made){
    close();
    book=made;
    const root=$('bookView'),stage=root.querySelector('.bvStage'),canvas=stage.querySelector('canvas'),fresh=stage.cloneNode(true);
    /* a fresh stage has no listeners of the last book */
    stage.replaceWith(fresh);
    view={root,stage:fresh,canvas:fresh.querySelector('canvas'),x:null,turned:0,side:'R',zoom:1,scale:1,fit:1,camera:{x:BW/2,y:H/2},clock:0,flight:null,motion:null,fade:0,linings:{},
      label:$('bvWhere'),select:$('bvGo'),prev:$('bvPrev'),next:$('bvNext'),out:$('bvOut'),into:$('bvIn'),sound:$('bvSound'),words:$('bvWords')};
    view.x=view.canvas.getContext('2d');
    fresh.setAttribute('aria-label',book.title+' of '+(decreeKnown(book.student.namaLatin)||'the student')+'. A book: arrow keys turn the pages.');
    view.select.innerHTML=chapters().map(([name,number])=>'<option value="'+number+'">'+escapeHtml(name)+'</option>').join('');
    view.select.onchange=()=>goTo(Number(view.select.value));
    view.prev.onclick=previous;view.next.onclick=next;view.out.onclick=()=>glide(view.zoom/1.5);view.into.onclick=()=>glide(view.zoom*1.5);view.sound.onclick=()=>{Sound.toggle();bar()};
    root.hidden=false;root.classList.remove('is-keys');
    view.hint=$('bvHint');view.hint.classList.remove('is-gone');view.hint.textContent=window.matchMedia('(pointer: coarse)').matches?'Swipe to turn the page, double-tap to zoom':'Drag or click a page to turn it, scroll to zoom';
    root.onkeydown=event=>{if(event.key==='Tab'||/^Arrow/.test(event.key))root.classList.add('is-keys')};
    hands();
    const fitAgain=()=>{if(!view)return;const was=view.single;measure();if(view.flight){view.flight=null;view.motion=null}if(was!==view.single)view.zoom=1;view.scale=view.fit*view.zoom;clampCamera();bar();draw();prepare()};
    if(window.ResizeObserver){view.watch=new ResizeObserver(()=>{const box=view&&view.stage.getBoundingClientRect();if(box&&box.width&&(Math.abs(box.width-view.cw)>1||Math.abs(box.height-view.ch)>1))fitAgain()});view.watch.observe(fresh)}
    measure();clampCamera();bar();draw();prepare();
    fresh.focus({preventScroll:true});
  }
  function close(){
    BookPick.close();
    clearTimeout(idle);clearTimeout(settling);
    if(view&&view.watch)view.watch.disconnect();
    faces.forEach(item=>{item.canvas.width=item.canvas.height=1});faces.clear();
    const root=$('bookView');if(root)root.hidden=true;
    view=null;book=null;
  }

  /* ---------- download ---------- */
  /* plain letters only: the hidden text of a PDF has no Japanese and no macrons */
  const plain=value=>String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-').replace(/[^\x20-\x7e]/g,'').replace(/\s+/g,' ').trim();
  const wordOf=which=>which==='book'?'':'_'+book.singles[which].term.replace(/[^0-9A-Za-z]+/g,'');
  /* which: 'book', or the number of a semester */
  async function pdf(progress,name,which){
    await ensurePdfLibraries();
    const JsPdf=window.jspdf&&window.jspdf.jsPDF;
    if(!JsPdf)throw new Error('jsPDF library is unavailable.');
    /* A4: upright for the closed book, landscape for two open pages */
    const mine=book,title=name+wordOf(which)+'.pdf',list=sheetsOf(which).map(({size:[wide,high],draw})=>{const tall=high>wide,scale=841.89/(tall?high:wide);return{wide:wide*scale,high:high*scale,scale,lie:tall?'portrait':'landscape',draw}});
    const file=new JsPdf({orientation:list[0].lie,unit:'pt',format:[list[0].wide,list[0].high],compress:true,putOnlyUsedFonts:true});
    for(let step=0;step<list.length;step++){
      progress('Drawing '+(step+1)+' of '+list.length+'...');
      await delay(30);
      if(book!==mine)throw new Error('The document was closed.');
      const log=[],page=list[step],canvas=page.draw(2,log);
      if(step)file.addPage([page.wide,page.high],page.lie);
      file.addImage(canvas.toDataURL('image/jpeg',.9),'JPEG',0,0,page.wide,page.high,undefined,'FAST');
      canvas.width=canvas.height=1;
      try{
        if(typeof file.GState==='function')file.setGState(new file.GState({opacity:0}));else file.setTextColor(255,255,255);
        file.setFont('helvetica','normal');
        log.forEach(item=>{const words=plain(item.t);if(words){file.setFontSize(Math.max(4,item.s*page.scale*.86));file.text(words,item.x*page.scale,item.y*page.scale)}});
        if(typeof file.GState==='function')file.setGState(new file.GState({opacity:1}));
      }catch(error){console.warn('The text layer was skipped:',error)}
    }
    return{name:title,blob:file.output('blob')};
  }
  /* one semester, one picture */
  async function png(progress,name,number){
    progress('Drawing the picture...');
    await delay(30);
    if(!book)throw new Error('The document was closed.');
    const title=name+wordOf(number)+'.png',canvas=poster(number,1.5);
    const blob=await new Promise((resolve,reject)=>canvas.toBlob(made=>made&&made.size?resolve(made):reject(new Error('The picture could not be made.')),'image/png'));
    canvas.width=canvas.height=1;
    return{name:title,blob};
  }

  return{open,close,pdf,png,sheet,sheets,sheetsOf,poster,semesters,nowSemester,next,previous,goTo,Sound,state:()=>view&&{turned:view.turned,side:view.side,single:view.single,zoom:view.zoom,busy:Boolean(view.flight||view.motion),leaves:leaves(),pages:count(),faces:faces.size,scale:view.scale},
    /* for checks: a leaf held still */
    hold(from,to,p){view.turned=from;const flight=begin(from,to);flight.p=p;follow(flight,flight.startX,flight.endX);draw()},letGo(){view.flight=null;view.camera.x=rest();draw()}};
})();

/* ---------- choosing what to download ----------
   One semester (cover, profile and that semester), or the whole book. The
   whole book comes as a PDF only. */
const BookPick=(()=>{
  let box=null,kind='pdf',chosen='book',timer=0,back=null;
  const card=()=>$('documentReviewModal').querySelector('.documentReviewCard'),format=()=>kind==='pdf'?'PDF':'PNG';
  function open(which){
    if(box)return;
    kind=which;back=document.activeElement;
    const list=BookView.semesters(),pages=BookView.state().pages;
    chosen=kind==='pdf'?'book':list.length?BookView.nowSemester():null;
    const choice=(key,name,note,extra)=>'<button type="button" class="bpView'+(extra||'')+'" role="radio" aria-checked="false" data-choice="'+key+'"><span class="bpPicture" aria-hidden="true"></span><span class="bpName"><strong>'+escapeHtml(name)+'</strong><em>'+escapeHtml(note)+'</em></span></button>';
    box=document.createElement('div');
    box.className='bookPick';box.tabIndex=-1;
    box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','Download as '+format());
    box.innerHTML='<div class="bpBox"><div class="phTop"><h2>Download as '+format()+'</h2><button type="button" class="phX" data-bp="close" aria-label="Close"></button></div>'+
      '<p class="bpText">'+(kind==='pdf'?'Choose the whole book, or one semester with the cover and the profile.':'One picture with the cover, the profile and the semester you choose. The whole book is available as PDF.')+'</p>'+
      '<div class="bpGrid" role="radiogroup" aria-label="What to download">'+
        (kind==='pdf'?choice('book','Whole book',pages+' pages, cover to cover',' is-book')+(list.length?'<h3>One semester</h3>':''):list.length?'':'<p class="bpNone">No semester is recorded yet.</p>')+
        list.map((item,at)=>choice(at,item.term,item.year)).join('')+'</div>'+
      '<div class="bpFoot"><button type="button" class="phGo" data-bp="go"></button></div></div>';
    box.addEventListener('click',press);
    box.addEventListener('keydown',step);
    $('documentReviewModal').appendChild(box);
    card().inert=true;
    mark();
    const now=picked();
    if(now){const grid=box.querySelector('.bpGrid'),low=now.offsetTop+now.offsetHeight-grid.offsetTop-grid.clientHeight;if(low>0)grid.scrollTop=low+20}
    box.focus({preventScroll:true});
    /* the small pictures come one after the other, so the window opens at once */
    const waiting=Array.from(box.querySelectorAll('.bpView')),sharp=Math.min(2,window.devicePixelRatio||1);
    const draw=()=>{
      const item=waiting.shift();
      if(!item||!box)return;
      const key=item.dataset.choice;
      item.querySelector('.bpPicture').appendChild(key==='book'?BookView.sheet(0,.16*sharp):BookView.poster(Number(key),.13*sharp));
      timer=setTimeout(draw,12);
    };
    timer=setTimeout(draw,30);
  }
  const picked=()=>box.querySelector('.bpView[data-choice="'+chosen+'"]');
  function mark(){
    box.querySelectorAll('.bpView').forEach(item=>{const on=item.dataset.choice===String(chosen);item.setAttribute('aria-checked',String(on));item.tabIndex=on?0:-1});
    const go=box.querySelector('[data-bp=go]');
    go.disabled=chosen===null;
    go.textContent='Download '+(chosen==='book'?'the whole book':chosen===null?'':BookView.semesters()[chosen].term)+' as '+format();
  }
  const choose=item=>{chosen=item.dataset.choice==='book'?'book':Number(item.dataset.choice);mark()};
  function step(event){
    const way={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[event.key],all=Array.from(box.querySelectorAll('.bpView')),at=all.indexOf(document.activeElement);
    if(!way||at<0)return;
    event.preventDefault();
    const item=all[(at+way+all.length)%all.length];choose(item);item.focus();
  }
  function press(event){
    if(event.target===box){close();return}
    const view=event.target.closest('.bpView'),button=event.target.closest('[data-bp]');
    if(view){choose(view);return}
    if(!button||button.disabled)return;
    if(button.dataset.bp==='close'){close();return}
    const which=kind,what=chosen;close();downloadBook(which,what);
  }
  function close(){
    if(!box)return;
    clearTimeout(timer);
    box.querySelectorAll('canvas').forEach(canvas=>{canvas.width=canvas.height=1});
    box.remove();box=null;
    card().inert=false;
    if(back&&back.isConnected)back.focus({preventScroll:true});
  }
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&box){event.stopPropagation();event.preventDefault();close()}},true);
  return{open,close,isOpen:()=>Boolean(box)};
})();

/* =====================================================================
   V216 — THE ACADEMIC RECORDS AS A LINK
   .../?record=2607KSI004 opens the book by itself: a cover to open and pages
   to turn. Nothing else of the site is shown or loaded, and nothing can be
   downloaded there. The address always follows the Gakusei ID. A semester
   that is not published is not in this book either.
   ===================================================================== */
const RecordLink=(()=>{
  const clean=value=>String(value||'').normalize('NFKC').replace(/[^A-Za-z0-9]/g,'').toUpperCase();
  const id=clean(new URLSearchParams(location.search).get('record')),active=Boolean(id);
  const home=()=>location.href.split(/[?#]/)[0].replace(/index\.html$/,'');
  const addressOf=student=>home()+'?record='+encodeURIComponent(clean(student));

  /* ---------- the short address: mahoutokoro.github.io/2607KSI004 ----------
     One file (404.html) in the repository of the bare address leads to the book.
     The choice is offered only where that file is really there. */
  const KIND='mahoutokoro-gakusei-link-kind';
  const shortOf=student=>/^(?=.*\d)[A-Z0-9]{4,20}$/.test(clean(student))?location.origin+'/'+clean(student):'';
  let asked=null;
  function findShort(){
    if(!/^https?:$/.test(location.protocol)||new URL(home()).pathname==='/')return Promise.resolve(false);
    if(!asked)asked=fetch(location.origin+'/404.html',{cache:'no-cache',credentials:'omit'}).then(answer=>answer.ok?answer.text():'').then(text=>text.includes('name="gakusei-short-link"')).catch(()=>false).then(found=>{if(!found)asked=null;return found});
    return asked;
  }
  const lastKind=()=>{try{return localStorage.getItem(KIND)==='short'?'short':'full'}catch(error){return'full'}};
  const keepKind=kind=>{try{localStorage.setItem(KIND,kind)}catch(error){}};

  /* ---------- the page behind the link ---------- */
  function door(title,text,failed){
    const element=$('recordDoor');
    element.classList.toggle('is-failed',Boolean(failed));
    $('recordDoorTitle').textContent=title;$('recordDoorText').textContent=text;
    $('recordDoorActions').hidden=!failed;$('recordDoorHome').href=home();
  }
  async function start(){
    document.documentElement.classList.add('is-record');
    door('Opening the academic records',id);
    try{
      const [data]=await Promise.all([GakuseiDataService.getAcademicPdfPayload(id,'','transcript'),AcademicPublicationControl.reload()]);
      const payload=AcademicPublicationControl.filterPdfPayload(data);
      if(!Array.isArray(payload.records)||!payload.records.length)throw new Error('not published');
      await buildAcademicPdf(payload);
      document.title='Academic Records of '+(decreeKnown(payload.student.namaLatin)||id);
      $('documentProfileLink').href=home()+'?id='+encodeURIComponent(id);
      document.documentElement.classList.add('is-record-open');
    }catch(error){
      console.error(error);
      if(/not published/.test(error&&error.message))door('Not published yet','The academic records of '+id+' are not published yet.',true);
      else door('Record not opened','No academic record could be opened for '+id+'. Check the link, or try again.',true);
    }
  }

  /* ---------- the window with the link ---------- */
  let box=null,back=null,waiting=false;
  async function share(){
    if(box||waiting)return;
    /* known at once except the first time; never waits long */
    waiting=true;const found=await withTimeout(findShort(),1200,false).catch(()=>false);waiting=false;
    const payload=currentDocumentReview&&currentDocumentReview.documentData&&currentDocumentReview.documentData.payload,student=payload&&payload.student;
    if(box||!student||$('documentReviewModal').classList.contains('hidden'))return;
    const full=addressOf(student.nomorId),short=found?shortOf(student.nomorId):'',name=decreeKnown(student.namaLatin)||student.nomorId;
    const tweet=url=>'https://twitter.com/intent/tweet?text='+encodeURIComponent('Academic Records of '+name+', Mahoutokoro Institute of Spirit and Magic')+'&url='+encodeURIComponent(url);
    const choice=(kind,label)=>'<label><input type="radio" name="rlKind" value="'+kind+'"'+(kind===now?' checked':'')+'><span>'+label+'</span></label>';
    let now=short?lastKind():'full',address=now==='short'?short:full;
    back=document.activeElement;
    box=document.createElement('div');
    box.className='bookPick rlSheet';box.tabIndex=-1;
    box.setAttribute('role','dialog');box.setAttribute('aria-modal','true');box.setAttribute('aria-label','Share link');
    box.innerHTML='<div class="bpBox"><div class="phTop"><h2>Share link</h2><button type="button" class="phX" data-rl="close" aria-label="Close"></button></div>'+
      '<p class="bpText">Anyone with this link can open the book of '+escapeHtml(name)+' and turn its pages.</p>'+
      (short?'<div class="rlKind" role="radiogroup" aria-label="Link length">'+choice('full','Full link')+choice('short','Short link')+'</div>':'')+
      '<div class="rlField"><input type="text" readonly aria-label="Link" value="'+escapeHtml(address)+'"></div>'+
      '<div class="bpFoot rlFoot"><button type="button" class="phGo" data-rl="copy">Copy link</button>'+
      '<a class="phGo is-second" target="_blank" rel="noopener" href="'+escapeHtml(tweet(address))+'">Post on X</a></div></div>';
    const field=box.querySelector('.rlField input'),copy=box.querySelector('[data-rl=copy]');
    field.addEventListener('focus',()=>field.select());
    box.addEventListener('change',event=>{
      if(event.target.name!=='rlKind')return;
      now=event.target.value;keepKind(now);address=now==='short'?short:full;
      field.value=address;copy.textContent='Copy link';box.querySelector('a.phGo').href=tweet(address);
    });
    box.addEventListener('click',async event=>{
      const button=event.target.closest('[data-rl]');
      if(event.target===box||button&&button.dataset.rl==='close'){close();return}
      if(button!==copy)return;
      const done=await copyPlainText(address);
      if(!box)return;
      copy.textContent=done?'Link copied':'Select the link and copy it';
      if(!done)field.focus();
      setTimeout(()=>{if(box)copy.textContent='Copy link'},2200);
    });
    $('documentReviewModal').appendChild(box);
    $('documentReviewModal').querySelector('.documentReviewCard').inert=true;
    box.focus({preventScroll:true});
  }
  function close(){
    if(!box)return;
    box.remove();box=null;
    $('documentReviewModal').querySelector('.documentReviewCard').inert=false;
    if(back&&back.isConnected)back.focus({preventScroll:true});
  }
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&box){event.stopPropagation();event.preventDefault();close()}},true);
  return{active,start,share,close,addressOf,shortOf,findShort};
})();

/* ---------- from the school data to a book ---------- */
/* a picture that may also be saved again, or null */
async function bookImage(urls,stamp){
  const list=uniqueImageUrls(urls),tries=[];
  list.forEach(url=>{tries.push(corsSafeImageUrl(url))});list.forEach(url=>{if(!tries.includes(url))tries.push(url)});
  for(const url of tries){
    const image=await new Promise(resolve=>{
      const item=new Image(),timer=setTimeout(()=>resolve(null),9000);
      item.crossOrigin='anonymous';item.referrerPolicy='no-referrer';
      item.onload=()=>{clearTimeout(timer);resolve(item.naturalWidth>1?item:null)};item.onerror=()=>{clearTimeout(timer);resolve(null)};
      item.src=cache(url);
    });
    if(!image)continue;
    try{const test=document.createElement('canvas');test.width=test.height=1;const pen=test.getContext('2d');pen.drawImage(image,0,0,1,1);pen.getImageData(0,0,1,1)}catch(error){continue}
    if(!stamp)return image;
    const clear=makeTransparentStampDataUrl(image);
    if(!clear)return image;
    return new Promise(resolve=>{const item=new Image();item.onload=()=>resolve(item);item.onerror=()=>resolve(image);item.src=clear});
  }
  return null;
}
/* "2026年3月30日", "30 March 2026", "30/03/2026" → 2026-03-30; '' when it is no date */
function bookDay(value){
  const text=String(value||'').normalize('NFKC').trim(),pad=number=>String(number).padStart(2,'0');
  const make=(y,m,d)=>m>=1&&m<=12&&d>=1&&d<=31?y+'-'+pad(m)+'-'+pad(d):'';
  let hit=text.match(/(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})\s*(?:月|[-/.])\s*(\d{1,2})/);
  if(hit)return make(hit[1],Number(hit[2]),Number(hit[3]));
  hit=text.match(/(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})/);
  if(hit)return make(hit[3],Number(hit[2]),Number(hit[1]));
  const MONTHS=['jan','feb','mar','apr','m(?:ay|ei)','jun','jul','a(?:ug|gu)','sep','o[ck]t','nov','de[cs]'],lower=text.toLowerCase(),month=MONTHS.findIndex(name=>new RegExp('(?:^|[^a-z])'+name).test(lower))+1,year=(lower.match(/\d{4}/)||[])[0],day=(lower.replace(/\d{4}/,' ').match(/\d{1,2}/)||[])[0];
  return month&&year&&day?make(year,month,Number(day)):'';
}
async function makeAcademicBook(payload){
  const student=payload.student||{},assets=payload.assets||{},graduated=Boolean(student.isGraduated),number=BookPages.numberOf;
  const model=buildTranscriptModel(payload.records||[],payload.contributions||[],payload.unrecordedAchievements||[]);
  const list=model.semesterRecords,latest=Math.max(0,...(payload.records||[]).map(item=>number(item&&(item.semesterTitle||item.sheetName))));
  await Promise.all([
    loadDecreeFonts(JSON.stringify([student,payload.records,payload.contributions,payload.unrecordedAchievements,SiteText.raw('officials')])+' 年生魔法所専通知簿 ō 0123456789 Academic Records Issued Headmaster Student Affairs'),
    withTimeout(SiteText.load(false).catch(()=>false),4000,false)
  ]);
  /* who signs: a semester page its own officials, the summary those of the graduation day */
  const signers=new Map(),closing=graduated?SchoolOfficials.date(bookDay(student.graduationDate),latest):SchoolOfficials.current(latest);
  list.forEach(item=>{const n=number(item.semesterTitle||item.sheetName);if(!signers.has(n))signers.set(n,SchoolOfficials.semester(n))});
  const people=Array.from(signers.values()).concat(closing).flatMap(pair=>[pair.headmaster,pair.affairs]),stamps=new Map();
  people.forEach(person=>{const key=person.stamps.join('|');if(key&&!stamps.has(key))stamps.set(key,bookImage(person.stamps,true))});
  const devotedCover=model.devotedRecord?mediaImageUrls(model.devotedRecord.devotedStudentCover):[];
  const [photo,crest,logo,emblem,cover]=await Promise.all([
    bookImage((assets.photoUrls||[]).concat(assets.photo||[])),bookImage((assets.dormLogoUrls||[]).concat(assets.dormLogo||[])),
    bookImage((assets.headerLogoUrls||[]).concat(assets.headerLogo||[],PROMOTION_LOGO_DATA_URL)),BookArt.loadEmblem(),devotedCover.length?bookImage(devotedCover):null
  ]);
  for(const person of people)person.image=await(stamps.get(person.stamps.join('|'))||null);
  const art={photo,crest,logo,cover,emblem},sign=n=>signers.get(n);
  /* a right-hand page always has a left-hand one */
  const even=list=>{if(list.length%2)list.push(BookPages.last());return list},termOf=item=>decreeKnown((String(item.semesterTitle||item.sheetName||'').match(/\d+\s*A\.\s*R\.?/i)||[item.semesterTitle||item.sheetName])[0]);
  const singles=list.map(item=>({term:termOf(item)||'–',year:gakuseiYear(decreeKnown(item.nenseiLabel))||'',record:item,pages:even(BookPages.single(payload,model,item,art,sign))}));
  return{title:'Academic Records',kanji:'通知簿',student,art,pages:even(BookPages.whole(payload,model,art,sign,closing)),singles};
}

/* =====================================================================
   V186 — NENSEI PROMOTION RECAP AS A LETTER FROM THE SCHOOL
   Every student of the semester, grouped by year: promoted first, then those
   without a status, then retained. The list flows over as many pages as it
   needs. The counts are the ones shown on the site.
   ===================================================================== */
const recapKind=row=>/PROMOTED/i.test(row.gradeStatus||'')?'promoted':/RETAINED/i.test(row.gradeStatus||'')?'retained':'open';
const recapYear=row=>Number((String(row.nenseiLabel||'').match(/\d+/)||[0])[0]);

function recapSheet(data,first){
  const rows=data.rows||[],summary=data.summary||{},assets=data.assets||{};
  const term=(String(data.semesterTitle||'').match(/\d+\s*A\.\s*R\.?/i)||[data.semesterTitle||'–'])[0];
  const counts=[['Students','students',summary.total],['Promoted','promoted',summary.promoted],['Retained','retained',summary.retained]];
  if(Number(summary.unspecified)>0)counts.push(['Unspecified','unspecified',summary.unspecified]);
  const houses=['TSY','KSI','YMY'].map(code=>rows.find(row=>row.dormCode===code&&(row.crestUrls||[]).length)).filter(Boolean).map(row=>row.crestUrls);
  const sheet=letterSheet({assets,generatedDateLatin:data.generatedDateLatin,officials:data.officials},{
    title:'Nensei Promotion Recap',first,className:'recapLetter',kind:'recap',crests:houses,
    intro:body=>transcriptElement('div','rcSummary'+(first?counts.length>3?' is-four':'':' is-brief'),
      '<div class="rcTerm"><strong><span>'+escapeHtml(term)+'</span></strong>'+(first?'<em>Semester</em>':'')+'</div>'+
      (first
        ?counts.map(([label,,value])=>'<div><strong>'+Number(value||0)+'</strong><em>'+label+'</em></div>').join('')
        :'<p>'+counts.map(([,word,value])=>Number(value||0)+' '+(word==='students'&&Number(value)===1?'student':word)).join(', ')+'</p>'),body)
  });
  sheet.flow.classList.add('rcFlow');
  sheet.more=transcriptElement('p','lrMore','',sheet.body);
  sheet.body.insertBefore(sheet.more,sheet.flow.nextSibling);
  return sheet;
}

function recapRow(row,number){
  const kind=recapKind(row),known=decreeKnown,line=transcriptElement('div','rcRow is-'+kind);
  const house=known(row.asrama).toLocaleLowerCase('en-US').replace(/(^|\s)\p{L}/gu,letter=>letter.toLocaleUpperCase('en-US'));
  const rank=decreeSentence(row.rankingResult),kanji=known(row.namaKanji),name=known(row.namaLatin)||'–';
  transcriptElement('span','rcNumber',String(number),line);
  const face=transcriptElement('span','rcFace','<b>'+escapeHtml(name.charAt(0))+'</b>',line);
  if((row.photoUrls||[]).length)appendDocumentImage(face,row.photoUrls,'rcPhoto','Student photo','');
  transcriptElement('p','rcName','<span>'+escapeHtml(name)+'</span>'+(kanji?' <b lang="ja">'+escapeHtml(kanji)+'</b>':'')+(known(row.remarks)?'<em>'+escapeHtml(known(row.remarks))+'</em>':''),line);
  transcriptElement('span','rcId',decreeValue(row.nomorId),line);
  const home=transcriptElement('span','rcHouse','',line);
  if((row.crestUrls||[]).length)appendDocumentImage(home,row.crestUrls,'rcCrest','','');
  transcriptElement('i','',escapeHtml(house||'–'),home);
  const status=kind==='retained'?'Retained':kind==='open'?decreeSentence(row.gradeStatus)||'No status':'';
  transcriptElement('span','rcResult',(status?'<strong>'+escapeHtml(status)+'</strong>':'')+(rank?(status?'<em>'+escapeHtml(rank)+'</em>':'<strong>'+escapeHtml(rank)+'</strong>'):''),line);
  return line;
}

function composeRecap(data,host,close){
  const order={promoted:0,open:1,retained:2},groups=new Map(),sheets=[];
  (data.rows||[]).forEach(row=>{const year=recapYear(row);if(!groups.has(year))groups.set(year,[]);groups.get(year).push(row)});
  const turn=()=>{
    const sheet=recapSheet(data,!sheets.length);
    if(close)sheet.page.classList.add('is-close');
    sheet.count=0;
    host.appendChild(sheet.page);
    sheets.push(sheet);
    return sheet;
  };
  let sheet=turn(),number=0;
  if(!groups.size)transcriptElement('p','lrNone','No student record was found for this semester.',sheet.flow);
  /* highest year first; students without a year close the list */
  Array.from(groups.keys()).sort((a,b)=>b-a).forEach(year=>{
    const rows=groups.get(year).slice().sort((a,b)=>order[recapKind(a)]-order[recapKind(b)]);
    const tally=[['promoted','promoted'],['open','unspecified'],['retained','retained']]
      .map(([kind,word])=>[rows.filter(row=>recapKind(row)===kind).length,word]).filter(([count])=>count).map(([count,word])=>count+' '+word).join(', ');
    let index=0;
    while(index<rows.length){
      const block=transcriptElement('section','','<div class="rcYear"><h2>'+(year?year+'<span lang="ja">年生</span>':'Year not recorded')+(index?', continued':'')+'</h2><em>'+tally+'</em></div>',sheet.flow);
      const start=index,fresh=sheet.flow.children.length===1;
      while(index<rows.length){
        const line=recapRow(rows[index],number+1);
        block.appendChild(line);
        if(sheet.full()&&!(fresh&&index===start)){line.remove();break}
        index++;number++;sheet.count++;
      }
      if(index===rows.length)break;
      /* a heading never stays behind with a single student */
      if(!fresh&&index-start<2){block.remove();number-=index-start;sheet.count-=index-start;index=start}
      sheet=turn();
    }
  });
  let shown=0;
  sheets.forEach((item,at)=>{
    shown+=item.count;
    item.number(at+1,sheets.length);
    const rest=(data.rows||[]).length-shown;
    if(rest>0)item.more.textContent=rest+' more '+(rest===1?'student':'students')+(at+2===sheets.length?' on page '+sheets.length:' on the following pages');
  });
  return sheets.map(item=>item.page);
}

function createPromotionPages(data){
  const host=transcriptElement('div','','',document.body);
  host.setAttribute('aria-hidden','true');
  host.style.cssText='position:fixed;left:-20000px;top:0;width:816px;visibility:hidden;pointer-events:none;z-index:-2147483647';
  try{
    let pages=composeRecap(data,host,false);
    /* closer rows only when they save a page of a short list */
    if(pages.length===2||pages.length===3){
      const closer=composeRecap(data,host,true);
      if(closer.length<pages.length)pages=closer;
    }
    pages.forEach(page=>page.remove());
    return pages;
  }finally{
    host.remove();
  }
}



function transcriptNenseiNumber(record){
  const level=Number(record&&record.nensei);
  return Number.isInteger(level)&&level>=1&&level<=7?level:7;
}

function transcriptNenseiLabel(record){
  const raw=String(record&&record.nenseiLabel||'')
    .normalize('NFKC')
    .replace(/\s+/g,' ')
    .trim();
  if(raw&&!/^-$/.test(raw)&&!/NENSEI\s+NOT\s+DETECTED/i.test(raw))return raw;
  return `${transcriptNenseiNumber(record)} NENSEI`;
}

function buildTranscriptModel(records,contributions,unrecordedAchievements){
  const safeRecords=(Array.isArray(records)?records:[])
    .filter(record=>record&&record.sourceAvailable!==false)
    .slice()
    .sort((a,b)=>(Number(a.semesterSortKey)||0)-(Number(b.semesterSortKey)||0));

  const devotedRecord=safeRecords.find(record=>record&&record.recordType==='GRADUATED_DEVOTED')||null;
  const academicRecords=safeRecords.filter(record=>!record||record.recordType!=='GRADUATED_DEVOTED');

  /*
   * TRANSCRIPT RETAINED/PROMOTED RULE
   * - Bila dalam Nensei yang sama ada semester RETAINED dan PROMOTED,
   *   transcript hanya memakai record berstatus PROMOTED untuk Nensei itu.
   * - Bila Nensei tersebut belum punya record PROMOTED, record RETAINED tetap
   *   boleh menyumbang nilai non-zero agar hasil belajar yang valid tidak hilang.
   * - Nilai 0 yang berasal dari record RETAINED tidak dimasukkan ke transcript.
   *
   * Halaman siswa tetap menampilkan timeline lengkap; penyaringan ini hanya
   * berlaku untuk buku Academic Records.
   */
  const transcriptStatus=record=>String(record&&record.gradeStatus||'')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/\s+/g,' ')
    .trim();
  const isPromotedRecord=record=>/\bPROMOTED\b|\bNAIK\b|LULUS KE TINGKAT/i.test(transcriptStatus(record));
  const isRetainedRecord=record=>/\bRETAINED\b|TIDAK NAIK|TINGGAL KELAS/i.test(transcriptStatus(record));

  const promotedNensei=new Set(
    academicRecords
      .filter(record=>isPromotedRecord(record))
      .map(record=>Number(record.nensei)||0)
      .filter(level=>level>0)
  );

  const transcriptRecords=academicRecords.filter(record=>{
    const level=Number(record.nensei)||0;
    return !(level>0&&promotedNensei.has(level))||isPromotedRecord(record);
  });

  const subjectRows=[];
  transcriptRecords.forEach(record=>{
    const level=transcriptNenseiNumber(record);
    const subjects=Array.isArray(record.subjects)?record.subjects:[];
    const retained=isRetainedRecord(record);

    subjects.forEach(subject=>{
      const score=cleanTranscriptCell(subject&&subject.numberMark);
      const subjectName=String(subject&&subject.name||'').trim();
      if(!subjectName&&!score)return;

      const numericScore=parseTranscriptNumber(score);
      if(numericScore===null)return;
      if(retained&&numericScore===0)return;

      subjectRows.push({
        nensei:level,
        subjectName,
        subjectLabel:buildTranscriptSubjectLabel(subjectName,level),
        score
      });
    });
  });

  const achievementRows=[];
  academicRecords.forEach(record=>{
    const semester=String(record&&record.semesterTitle||record&&record.sheetName||'').trim()||'-';
    const achievements=Array.isArray(record&&record.achievements)?record.achievements:[];
    achievements.forEach(item=>{
      const achievement=String(item&&item.achievement||'').trim();
      const title=String(item&&item.title||'').trim();
      if(!achievement&&!title)return;
      const nenseiLabel=transcriptNenseiLabel(record);
      achievementRows.push({
        achievement:achievement||'-',
        title:title||'-',
        nensei:nenseiLabel,
        semester:String(item&&item.semester||semester).trim()||semester,
        order:Number(record&&record.semesterSortKey)||0
      });
    });
  });
  /* V174 — earned in a semester without an Academic Record, in its own place */
  (Array.isArray(unrecordedAchievements)?unrecordedAchievements:[]).forEach(item=>{
    achievementRows.push({
      achievement:String(item.achievement||'').trim()||'-',
      title:String(item.title||'').trim()||'-',
      nensei:String(item.nensei||'').trim()||'7 NENSEI',
      semester:String(item.semester||'').trim()||'-',
      order:Number(item.semesterNumber)||0
    });
  });
  achievementRows.sort((a,b)=>a.order-b.order);

  const contributionRows=(Array.isArray(contributions)?contributions:[])
    .map(item=>({
      officeEvent:String(item&&item.officeEvent||'').trim()||'-',
      contribution:String(item&&item.contribution||'').trim()||'-',
      nensei:String(item&&item.nensei||'').trim()||'7 NENSEI',
      semester:String(item&&item.semester||'').trim()||'-',
      semesters:Array.isArray(item&&item.semesters)?item.semesters:[]
    }));

  const studyMarks=subjectRows
    .map(row=>parseTranscriptNumber(row.score))
    .filter(value=>value!==null);
  const studyResult=studyMarks.length
    ? studyMarks.reduce((sum,value)=>sum+value,0)/studyMarks.length
    : null;

  /*
   * Alumni Devoted Student values come directly from GRADUATED:
   * J = title and K = score. The Devoted Student subject itself remains
   * visible in the 7 NENSEI Academic Record card and is not counted again
   * as a regular Study Result subject.
   */
  const devotedStudentTitle=devotedRecord
    ? cleanTranscriptCell(devotedRecord.devotedStudentTitle)
    : '';
  const devotedStudentMark=devotedRecord
    ? parseTranscriptNumber(devotedRecord.devotedStudentScore)
    : null;
  const finalScore=(studyResult!==null&&devotedStudentMark!==null)
    ? ((studyResult+devotedStudentMark)/2)
    : null;

  return {
    /* the semesters the transcript counts, oldest first, and the devoted record */
    semesterRecords:transcriptRecords,
    devotedRecord,
    subjectRows,
    achievementRows,
    contributionRows,
    studyResult,
    devotedStudentTitle,
    devotedStudentMark,
    finalScore
  };
}

function buildTranscriptSubjectLabel(subjectName,nensei){
  const name=String(subjectName||'').replace(/\s+/g,' ').trim();
  if(!name)return '';

  const level=Number(nensei);
  if(!Number.isInteger(level)||level<1||level>7)return name;

  /*
   * Nama mata pelajaran harus identik dengan Academic Record.
   * Transcript hanya menambahkan penanda Nensei di bagian akhir.
   */
  const suffixPattern=new RegExp('(?:\\s|^)(?:'+level+'\\s*年\\s*生|'+level+'\\s*NENSEI)\\s*$','i');
  return suffixPattern.test(name)
    ? name
    : `${name} ${level}年生`;
}

function cleanTranscriptCell(value){
  const text=String(value==null?'':value).trim();
  return text==='-'?'':text;
}

function parseTranscriptNumber(value){
  let source=String(value==null?'':value)
    .normalize('NFKC')
    .replace(/\s+/g,'')
    .replace(/[^0-9,+\-.]/g,'');
  if(!source)return null;

  const comma=source.lastIndexOf(',');
  const dot=source.lastIndexOf('.');
  if(comma>=0&&dot>=0){
    source=comma>dot
      ? source.replace(/\./g,'').replace(',','.')
      : source.replace(/,/g,'');
  }else if(comma>=0){
    const decimals=source.length-comma-1;
    source=decimals>0&&decimals<=2
      ? source.replace(/\./g,'').replace(',','.')
      : source.replace(/,/g,'');
  }

  const number=Number(source);
  return Number.isFinite(number)?number:null;
}

function formatTranscriptMark(value){
  if(value===null||value===undefined||value==='')return '';
  const numeric=Number(value);
  if(!Number.isFinite(numeric))return String(value);
  const fixed=numeric.toFixed(2);
  return fixed.replace(/\.00$/,'').replace(/(\.\d)0$/,'$1');
}



/* =====================================================================
   V156 — TRANSCRIPT CONTENT-AWARE COLUMN SIZING
   Presentation-only helper. It measures the longest visible value in each
   transcript column, then fits every column between safe minimum/maximum
   shares so no column becomes implausibly narrow or wastes page width.
   Data, filtering, graduation logic and pagination decisions are untouched.
   ===================================================================== */









function appendAcademicPageWatermark(page,logoUrls){
  const candidates=uniqueImageUrls([
    PROMOTION_LOGO_DATA_URL,
    ...(Array.isArray(logoUrls)?logoUrls:[logoUrls])
  ]);
  if(!page||!candidates.length)return null;

  const watermark=document.createElement('div');
  watermark.className='academicPageWatermark';

  const img=new Image();
  img.className='academicPageWatermarkImage';
  img.alt='';
  img.setAttribute('aria-hidden','true');
  img.referrerPolicy='no-referrer';
  img.crossOrigin='anonymous';
  img.dataset.assetState='loading';
  watermark.appendChild(img);
  page.appendChild(watermark);

  let index=0;
  const tryNext=()=>{
    if(index>=candidates.length){
      img.dataset.assetState='failed';
      watermark.remove();
      return;
    }
    img.src=cache(corsSafeImageUrl(candidates[index++]));
  };
  img.onload=()=>{
    img.dataset.assetState='loaded';
  };
  img.onerror=tryNext;
  tryNext();
  return watermark;
}







    function appendDocumentImage(container,urls,className,alt,fallbackText){
      const candidates=uniqueImageUrls(urls);
      if(!candidates.length){
        appendDocumentImageFallback(container,fallbackText);
        return null;
      }

      const img=new Image();
      img.className=className||'';
      img.alt=alt||'';
      img.referrerPolicy='no-referrer';
      img.crossOrigin='anonymous';
      img.dataset.assetState='loading';
      container.appendChild(img);

      let index=0;
      const tryNext=()=>{
        if(index>=candidates.length){
          img.dataset.assetState='failed';
          img.remove();
          appendDocumentImageFallback(container,fallbackText);
          return;
        }
        const url=candidates[index++];
        img.src=cache(corsSafeImageUrl(url));
      };

      img.onload=()=>{
        if((className||'').split(/\s+/).includes('stamp')&&!img.dataset.stampProcessed){
          const processed=makeTransparentStampDataUrl(img);
          if(processed){
            img.dataset.stampProcessed='1';
            img.src=processed;
            return;
          }
        }
        img.dataset.assetState='loaded';
      };
      img.onerror=tryNext;
      tryNext();
      return img;
    }


function makeTransparentStampDataUrl(image){
  try{
    if(!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return '';
    const canvas=document.createElement('canvas');
    canvas.width=image.naturalWidth;
    canvas.height=image.naturalHeight;
    const context=canvas.getContext('2d');
    if(!context)return '';
    context.drawImage(image,0,0);
    const frame=context.getImageData(0,0,canvas.width,canvas.height);
    const data=frame.data;
    for(let index=0;index<data.length;index+=4){
      const alpha=data[index+3];
      if(!alpha)continue;
      const red=data[index];
      const green=data[index+1];
      const blue=data[index+2];
      const max=Math.max(red,green,blue);
      const min=Math.min(red,green,blue);
      const brightness=(red+green+blue)/3;
      const saturation=max===0?0:(max-min)/max;
      if(brightness>249&&saturation<0.14){
        data[index+3]=0;
      }else if(brightness>236&&saturation<0.18){
        const factor=Math.max(0,Math.min(1,(249-brightness)/13));
        data[index+3]=Math.round(alpha*factor);
      }
    }
    context.putImageData(frame,0,0);
    return canvas.toDataURL('image/png');
  }catch(error){
    console.warn('Unable to build transparent stamp asset:',error);
    return '';
  }
}

    function appendDocumentImageFallback(container,textValue){
      const fallback=document.createElement('div');
      fallback.className='documentAssetFallback';
      fallback.textContent=textValue||'IMAGE UNAVAILABLE';
      container.appendChild(fallback);
      return fallback;
    }

    function pdfScoreCard(label,value,suffix){
      const raw=String(value==null||value===''?'-':value).trim();
      const normalized=raw==='-'?'-':raw+(suffix&&!new RegExp(suffix+'$','i').test(raw)?' '+suffix:'');
      return '<div class="pdfScoreCard">'+
        '<div class="pdfScoreLabel">'+escapeHtml(label)+'</div>'+ 
        '<div class="pdfScoreValue">'+escapeHtml(normalized)+'</div>'+ 
      '</div>';
    }

    function pdfSection(value){const e=document.createElement('div');e.className='pdfSection';e.textContent=value;return e}
    function pdfOutcome(label,value,cls){return'<div class="pdfOutcomeCard"><div class="pdfOutcomeLabel">'+label+'</div><div class="pdfOutcomeValue '+cls+'">'+escapeHtml(String(value||'-'))+'</div></div>'}
    function signature(role,urls,name){
      const block=document.createElement('div');
      block.className='signatureBlock';

      const roleElement=document.createElement('div');
      roleElement.className='signRole';
      roleElement.textContent=role;
      block.appendChild(roleElement);

      const stampWrap=document.createElement('div');
      stampWrap.className='stampWrap';
      appendDocumentImage(stampWrap,urls,'stamp',role+' hanko','HANKO');
      block.appendChild(stampWrap);

      const nameElement=document.createElement('div');
      nameElement.className='signName';
      nameElement.textContent=name;
      block.appendChild(nameElement);
      return block;
    }
    function pdfPage(cls){const e=document.createElement('section');e.className='pdfPage '+cls;return e}

    let documentReviewFitTimer=0;

    function clearMobileDocumentReviewFit(){
      const pagesBox=$('documentReviewPages');
      if(!pagesBox)return;
      Array.from(pagesBox.querySelectorAll('.mobileDocumentPageFrame')).forEach(frame=>{
        const page=frame.querySelector(':scope > .pdfPage');
        if(!page)return;
        page.style.position='';
        page.style.left='';
        page.style.top='';
        page.style.transform='';
        page.style.transformOrigin='';
        page.style.margin='';
        frame.replaceWith(page);
      });
      pagesBox.style.minWidth='';
      pagesBox.style.width='';
      pagesBox.style.justifyItems='';
    }

    function fitDocumentReviewPagesForViewport(){
      const pagesBox=$('documentReviewPages');
      const viewport=$('documentReviewViewport');
      if(!pagesBox||!viewport)return;

      if(window.innerWidth>768){
        clearMobileDocumentReviewFit();
        return;
      }

      const availableWidth=Math.max(250,viewport.clientWidth-8);
      const scale=Math.min(1,availableWidth/816);
      const pages=Array.from(pagesBox.querySelectorAll('.pdfPage'));
      pagesBox.style.minWidth='0';
      pagesBox.style.width='100%';
      pagesBox.style.justifyItems='center';

      pages.forEach(page=>{
        let frame=page.parentElement&&page.parentElement.classList.contains('mobileDocumentPageFrame')
          ? page.parentElement
          : null;
        if(!frame){
          frame=document.createElement('div');
          frame.className='mobileDocumentPageFrame';
          page.before(frame);
          frame.appendChild(page);
        }
        frame.style.width=`${Math.round(816*scale)}px`;
        frame.style.height=`${Math.round(1344*scale)}px`;
        page.style.position='absolute';
        page.style.left='0';
        page.style.top='0';
        page.style.margin='0';
        page.style.transformOrigin='0 0';
        page.style.transform=`scale(${scale})`;
      });
    }

    window.addEventListener('resize',()=>{
      clearTimeout(documentReviewFitTimer);
      documentReviewFitTimer=setTimeout(fitDocumentReviewPagesForViewport,90);
    },{passive:true});

    async function openDocumentReview(config){
      const settings=config||{};
      const pages=Array.isArray(settings.pages)?settings.pages:[],bound=Boolean(settings.book);
      if(!pages.length&&!bound)throw new Error('No document pages were generated.');

      const pagesBox=$('documentReviewPages');
      pagesBox.innerHTML='';
      pages.forEach(page=>pagesBox.appendChild(page));

      currentDocumentReview={
        title:settings.title||'DOCUMENT REVIEW',
        subtitle:settings.subtitle||'',
        fileName:settings.fileName||'MAHOUTOKORO_DOCUMENT.pdf',
        pages,
        book:settings.book||null,
        documentData:settings.documentData||null,
        fontEmbedCSS:''
      };

      text('documentReviewTitle',currentDocumentReview.title);
      text('documentReviewSubtitle',currentDocumentReview.subtitle);

      const pdfButton=$('documentDownloadButton');
      const pngButton=$('documentPngButton');
      [pdfButton,pngButton].forEach(button=>{
        if(button)button.disabled=true;
      });
      if(pdfButton)pdfButton.textContent='LOADING ASSETS...';
      if(pngButton)pngButton.textContent='LOADING ASSETS...';

      $('documentReviewModal').classList.toggle('is-book',bound);
      $('documentReviewViewport').hidden=bound;
      $('documentReviewModal').classList.remove('hidden');
      if(bound){
        document.body.classList.add('document-review-open');
        BookView.open(settings.book);
        pdfButton.disabled=pngButton.disabled=false;
        pdfButton.textContent='DOWNLOAD AS PDF';pngButton.textContent='DOWNLOAD AS PNG';
        return;
      }
      document.body.classList.add('document-review-open');
      $('documentReviewViewport').scrollTop=0;
      requestAnimationFrame(fitDocumentReviewPagesForViewport);

      await ensureJapaneseDocumentFont();
      await waitReviewImages(pagesBox,12000);
      if(document.fonts&&document.fonts.ready){
        try{await document.fonts.ready;}catch(error){}
      }
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      fitDocumentReviewPagesForViewport();

      if(pdfButton){
        pdfButton.disabled=false;
        pdfButton.textContent='DOWNLOAD AS PDF';
      }
      if(pngButton){
        pngButton.disabled=false;
        pngButton.textContent='DOWNLOAD AS PNG';
      }
    }

    function closeDocumentReview(){
      /* behind a link there is nothing but the book */
      if(RecordLink.active)return;
      RecordLink.close();
      BookView.close();
      clearMobileDocumentReviewFit();
      $('documentReviewModal').classList.add('hidden');
      document.body.classList.remove('document-review-open');
      $('documentReviewPages').innerHTML='';
      currentDocumentReview=null;
    }

    async function freezeCaptureComputedStyles(sourceRoot,cloneRoot){
      const sourceNodes=[sourceRoot,...sourceRoot.querySelectorAll('*')];
      const cloneNodes=[cloneRoot,...cloneRoot.querySelectorAll('*')];
      const count=Math.min(sourceNodes.length,cloneNodes.length);

      for(let index=0;index<count;index++){
        const sourceNode=sourceNodes[index];
        const cloneNode=cloneNodes[index];
        if(!(sourceNode instanceof Element)||!(cloneNode instanceof Element))continue;

        const computed=getComputedStyle(sourceNode);
        for(let propertyIndex=0;propertyIndex<computed.length;propertyIndex++){
          const propertyName=computed[propertyIndex];
          const propertyValue=computed.getPropertyValue(propertyName);
          if(!propertyValue)continue;
          cloneNode.style.setProperty(
            propertyName,
            propertyValue,
            computed.getPropertyPriority(propertyName)
          );
        }

        cloneNode.style.animation='none';
        cloneNode.style.transition='none';
        cloneNode.style.caretColor='transparent';
      }
    }

    function captureImageAsDataUrl(image){
      try{
        if(!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return '';
        if(image.dataset.keepSource&&/^data:/.test(image.src))return image.src;
        const maxDimension=2200;
        const ratio=Math.min(1,maxDimension/Math.max(image.naturalWidth,image.naturalHeight));
        const width=Math.max(1,Math.round(image.naturalWidth*ratio));
        const height=Math.max(1,Math.round(image.naturalHeight*ratio));
        const canvas=document.createElement('canvas');
        canvas.width=width;
        canvas.height=height;
        const context=canvas.getContext('2d');
        if(!context)return '';
        context.imageSmoothingEnabled=true;
        context.imageSmoothingQuality='high';
        context.drawImage(image,0,0,width,height);
        return canvas.toDataURL('image/png');
      }catch(error){
        return '';
      }
    }

    async function stabilizeCaptureCloneAssets(sourceRoot,cloneRoot){
      const sourceImages=Array.from(sourceRoot.querySelectorAll('img'));
      const cloneImages=Array.from(cloneRoot.querySelectorAll('img'));

      sourceImages.forEach((sourceImage,index)=>{
        const cloneImage=cloneImages[index];
        if(!cloneImage)return;
        const embedded=captureImageAsDataUrl(sourceImage);
        if(embedded){
          cloneImage.removeAttribute('crossorigin');
          cloneImage.src=embedded;
          cloneImage.dataset.assetState='loaded';
        }else{
          const stableSource=sourceImage.currentSrc||sourceImage.src||'';
          if(stableSource)cloneImage.src=stableSource;
        }
      });

      const sourceCanvases=Array.from(sourceRoot.querySelectorAll('canvas'));
      const cloneCanvases=Array.from(cloneRoot.querySelectorAll('canvas'));
      sourceCanvases.forEach((sourceCanvas,index)=>{
        const cloneCanvas=cloneCanvases[index];
        if(!cloneCanvas)return;
        try{
          cloneCanvas.width=sourceCanvas.width;
          cloneCanvas.height=sourceCanvas.height;
          const context=cloneCanvas.getContext('2d');
          if(context)context.drawImage(sourceCanvas,0,0);
        }catch(error){}
      });

      await waitReviewImages(cloneRoot,20000);
    }

    function documentCaptureHasVisibleContent(canvas){
      try{
        if(!canvas||!canvas.width||!canvas.height)return false;
        const context=canvas.getContext('2d',{willReadFrequently:true});
        if(!context)return true;

        const sampleColumns=16;
        const sampleRows=24;
        let colored=0;
        let dark=0;
        let sampled=0;

        for(let row=0;row<sampleRows;row++){
          for(let column=0;column<sampleColumns;column++){
            const x=Math.min(canvas.width-1,Math.max(0,Math.floor((column+.5)*canvas.width/sampleColumns)));
            const y=Math.min(canvas.height-1,Math.max(0,Math.floor((row+.5)*canvas.height/sampleRows)));
            const pixel=context.getImageData(x,y,1,1).data;
            const red=pixel[0],green=pixel[1],blue=pixel[2],alpha=pixel[3];
            if(alpha<10)continue;
            sampled++;
            const maximum=Math.max(red,green,blue);
            const minimum=Math.min(red,green,blue);
            if(maximum-minimum>14)colored++;
            if((red+green+blue)/3<205)dark++;
          }
        }

        if(!sampled)return false;
        return colored>=3||dark>=5;
      }catch(error){
        /* A tainted canvas is still visibly rendered; only pixel inspection failed. */
        return true;
      }
    }

    async function waitForLiveDocumentCaptureFrame(){
      /* Wait for the latest layout/font paint before capturing the ORIGINAL preview element. */
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await delay(80);
    }

    function withTimeout(promise,ms,onTimeoutValue){
      let timer=null;
      const timeout=new Promise(resolve=>{
        timer=setTimeout(()=>resolve(onTimeoutValue),ms);
      });
      return Promise.race([promise,timeout]).finally(()=>{
        if(timer)clearTimeout(timer);
      });
    }

    async function getDocumentSnapshotFontCss(pageElement){
      if(pageElement.classList.contains('decreePage')){
        const css=await withTimeout(decreeFontCss(pageElement),12000,'');
        if(css)return{css,timedOut:false};
      }
      if(
        currentDocumentReview &&
        typeof currentDocumentReview.fontEmbedCSS==='string' &&
        currentDocumentReview.fontEmbedCSS
      ){
        return {css:currentDocumentReview.fontEmbedCSS,timedOut:false};
      }

      if(!(window.htmlToImage&&typeof window.htmlToImage.getFontEmbedCSS==='function')){
        return {css:'',timedOut:true};
      }

      try{
        /*
         * Font embedding is best-effort only. It may involve many Noto Sans JP
         * unicode-range files, so it must never be allowed to freeze a download.
         */
        const result=await withTimeout(
          window.htmlToImage.getFontEmbedCSS(pageElement).then(css=>({css:css||'',timedOut:false})),
          4500,
          {css:'',timedOut:true}
        );
        if(!result.timedOut&&result.css&&currentDocumentReview){
          currentDocumentReview.fontEmbedCSS=result.css;
        }
        return result;
      }catch(error){
        console.warn('Font embedding skipped for document snapshot:',error);
        return {css:'',timedOut:true};
      }
    }

    async function createExactDocumentCapture(pageElement,scale){
      const desiredScale=Math.max(1,Number(scale)||3);
      if(!pageElement)throw new Error('Document preview page is unavailable.');

      /*
       * AUTO CAPTURE ENGINE (V47)
       * -------------------------
       * Captures the existing document preview automatically. No screen/tab
       * permission is requested. A temporary off-screen clone is made, all
       * computed styles are frozen, and already-loaded images are embedded
       * whenever possible before the browser-native SVG foreignObject snapshot.
       * Every asynchronous stage has a hard timeout so the download cannot hang
       * forever on fonts, images, or a blocked CDN.
       */
      await ensurePngLibrary();
      await ensureJapaneseDocumentFont();
      await waitReviewImages(pageElement,12000);
      if(document.fonts&&document.fonts.ready){
        try{await withTimeout(document.fonts.ready,3500,null);}catch(error){}
      }
      await waitForLiveDocumentCaptureFrame();

      const cssWidth=Math.max(1,Math.round(pageElement.offsetWidth||816));
      const cssHeight=Math.max(1,Math.round(pageElement.offsetHeight||1344));
      if(!cssWidth||!cssHeight)throw new Error('The document preview has no measurable size.');

      const captureHost=document.createElement('div');
      captureHost.setAttribute('aria-hidden','true');
      captureHost.style.cssText=[
        'position:fixed',
        'left:-20000px',
        'top:0',
        'width:'+cssWidth+'px',
        'height:'+cssHeight+'px',
        'overflow:hidden',
        'pointer-events:none',
        'z-index:-2147483647',
        'background:#fbf7ef'
      ].join(';');

      const captureClone=pageElement.cloneNode(true);
      captureClone.style.margin='0';
      captureClone.style.transform='none';
      captureClone.style.transformOrigin='0 0';
      captureClone.style.boxShadow='none';
      captureHost.appendChild(captureClone);
      document.body.appendChild(captureHost);

      try{
        await freezeCaptureComputedStyles(pageElement,captureClone);
        await stabilizeCaptureCloneAssets(pageElement,captureClone);
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));

        const fontResult=await getDocumentSnapshotFontCss(captureClone);
        const options={
          backgroundColor:'#fbf7ef',
          pixelRatio:desiredScale,
          cacheBust:false,
          skipAutoScale:true,
          width:cssWidth,
          height:cssHeight,
          canvasWidth:Math.max(1,Math.round(cssWidth*desiredScale)),
          canvasHeight:Math.max(1,Math.round(cssHeight*desiredScale)),
          fontEmbedCSS:fontResult.css||undefined,
          skipFonts:fontResult.timedOut||!fontResult.css,
          style:{
            margin:'0',
            transform:'none',
            transformOrigin:'0 0',
            animation:'none',
            transition:'none',
            boxShadow:'none'
          }
        };

        let canvas=null;
        try{
          canvas=await withTimeout(
            window.htmlToImage.toCanvas(captureClone,options),
            18000,
            null
          );
        }catch(error){
          console.warn('Primary auto-capture canvas failed:',error);
        }

        if(!canvas){
          const dataUrl=await withTimeout(
            window.htmlToImage.toPng(captureClone,options),
            18000,
            null
          );
          if(!dataUrl)throw new Error('Automatic document capture timed out. Please retry the download.');
          canvas=await dataUrlToCanvas(dataUrl);
        }

        if(!documentCaptureHasVisibleContent(canvas)){
          throw new Error('Automatic document capture returned an empty page.');
        }

        const targetWidth=Math.max(1,Math.round(816*desiredScale));
        const targetHeight=Math.max(1,Math.round(1344*desiredScale));
        if(canvas.width===targetWidth&&canvas.height===targetHeight)return canvas;

        const normalized=document.createElement('canvas');
        normalized.width=targetWidth;
        normalized.height=targetHeight;
        const context=normalized.getContext('2d');
        if(!context)throw new Error('Unable to normalize the automatic capture canvas.');
        context.imageSmoothingEnabled=true;
        context.imageSmoothingQuality='high';
        context.drawImage(canvas,0,0,canvas.width,canvas.height,0,0,targetWidth,targetHeight);
        canvas.width=1;
        canvas.height=1;
        return normalized;
      }finally{
        captureHost.remove();
      }
    }

    function dataUrlToCanvas(dataUrl){
      return new Promise((resolve,reject)=>{
        const image=new Image();
        image.onload=()=>{
          const canvas=document.createElement('canvas');
          canvas.width=Math.max(1,image.naturalWidth||image.width||1);
          canvas.height=Math.max(1,image.naturalHeight||image.height||1);
          const context=canvas.getContext('2d');
          if(!context){
            reject(new Error('Unable to create snapshot fallback canvas.'));
            return;
          }
          context.drawImage(image,0,0);
          resolve(canvas);
        };
        image.onerror=()=>reject(new Error('Unable to decode the SVG snapshot image.'));
        image.src=dataUrl;
      });
    }

/* a book draws its own sheets; nothing has to be captured from the screen */
async function downloadBook(kind,which){
  if(pdfBusy)return;
  pdfBusy=true;
  const buttons=[$('documentDownloadButton'),$('documentPngButton')],mine=buttons[kind==='pdf'?0:1],label=mine.textContent;
  buttons.forEach(button=>{button.disabled=true});
  mine.textContent=kind==='pdf'?'PREPARING PDF...':'PREPARING PNG...';
  try{
    const name=sanitizeDownloadName(currentDocumentReview.fileName||'MAHOUTOKORO_DOCUMENT.pdf','').replace(/\.pdf$/i,'');
    const made=await BookView[kind](showPdf,name,which);
    if(!made.blob||!made.blob.size)throw new Error('The generated file is empty.');
    await triggerBlobDownload(made.blob,made.name);
    setStatus(kind==='pdf'?'PDF downloaded.':'PNG picture downloaded.');
  }catch(error){
    console.error(error);
    setStatus((kind==='pdf'?'PDF':'PNG')+' error: '+(error.message||error));
  }finally{
    buttons.forEach(button=>{button.disabled=false});
    mine.textContent=label;
    pdfBusy=false;
    hidePdf();
  }
}

async function downloadReviewedDocumentAsPdf(){
      if(!currentDocumentReview||pdfBusy)return;
      if(currentDocumentReview.book)return BookPick.open('pdf');

      pdfBusy=true;
      const pdfButton=$('documentDownloadButton');
      const pngButton=$('documentPngButton');
      const oldPdfText=pdfButton?pdfButton.textContent:'';
      if(pdfButton){
        pdfButton.disabled=true;
        pdfButton.textContent='PREPARING PDF...';
      }
      if(pngButton)pngButton.disabled=true;
      showPdf('Starting automatic document capture...');

      try{
        await ensurePdfLibraries();
        await ensurePngLibrary();
        await ensureJapaneseDocumentFont();
        await waitReviewImages($('documentReviewPages'),12000);

        const JsPdf=window.jspdf&&window.jspdf.jsPDF;
        if(!JsPdf)throw new Error('jsPDF library is unavailable.');

        const pages=Array.from($('documentReviewPages').querySelectorAll('.pdfPage'));
        if(!pages.length)throw new Error('No document page is available.');

        const pdfWidth=612;
        const pdfHeight=1008;
        const captureScale=3;
        const pdf=new JsPdf({
          orientation:'portrait',
          unit:'pt',
          format:[pdfWidth,pdfHeight],
          compress:true,
          putOnlyUsedFonts:true
        });

        for(let index=0;index<pages.length;index++){
          if(index>0)pdf.addPage([pdfWidth,pdfHeight],'portrait');
          showPdf('Auto-capturing PDF page '+(index+1)+' of '+pages.length+'...');

          const canvas=await createExactDocumentCapture(pages[index],captureScale);
          showPdf('Embedding PDF page '+(index+1)+' of '+pages.length+'...');

          const photographic=Boolean(pages[index].dataset.photographic);
          const imageData=photographic?canvas.toDataURL('image/jpeg',.93):canvas.toDataURL('image/png');
          pdf.addImage(imageData,photographic?'JPEG':'PNG',0,0,pdfWidth,pdfHeight,undefined,'FAST');
          addInvisiblePreviewTextLayer(pdf,pages[index],pdfWidth,pdfHeight);

          canvas.width=1;
          canvas.height=1;
          if(index<pages.length-1)await delay(60);
        }

        const fileName=sanitizeDownloadName(
          currentDocumentReview.fileName||'MAHOUTOKORO_DOCUMENT.pdf',
          '.pdf'
        );

        showPdf('Creating PDF file...');
        const pdfBlob=pdf.output('blob');
        if(!pdfBlob||!pdfBlob.size)throw new Error('The generated PDF file is empty.');

        showPdf('Downloading '+fileName+'...');
        await triggerBlobDownload(pdfBlob,fileName);
        setStatus('PDF downloaded successfully using automatic capture.');
      }catch(error){
        console.error(error);
        setStatus('PDF error: '+(error.message||error));
      }finally{
        if(pdfButton){
          pdfButton.disabled=false;
          pdfButton.textContent=oldPdfText||'DOWNLOAD AS PDF';
        }
        if(pngButton)pngButton.disabled=false;
        pdfBusy=false;
        hidePdf();
      }
    }

    function addInvisiblePreviewTextLayer(pdf,pageElement,previewWidth,previewHeight){
      try{
        const pageRect=pageElement.getBoundingClientRect();
        if(!pageRect.width||!pageRect.height)return;

        const scaleX=previewWidth/pageRect.width;
        const scaleY=previewHeight/pageRect.height;
        const walker=document.createTreeWalker(
          pageElement,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode(node){
              const value=String(node.nodeValue||'').replace(/\s+/g,' ').trim();
              if(!value)return NodeFilter.FILTER_REJECT;
              const parent=node.parentElement;
              if(!parent)return NodeFilter.FILTER_REJECT;
              const tag=parent.tagName;
              if(['SCRIPT','STYLE','NOSCRIPT'].includes(tag))return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_ACCEPT;
            }
          }
        );

        const nodes=[];
        while(walker.nextNode())nodes.push(walker.currentNode);

        let transparentState=null;
        if(typeof pdf.setGState==='function'&&typeof pdf.GState==='function'){
          transparentState=new pdf.GState({opacity:0});
          pdf.setGState(transparentState);
        }else{
          pdf.setTextColor(255,255,255);
        }

        nodes.forEach(node=>{
          const value=String(node.nodeValue||'').replace(/\s+/g,' ').trim();
          if(!value)return;

          const range=document.createRange();
          range.selectNodeContents(node);
          const rect=range.getBoundingClientRect();
          range.detach();
          if(!rect.width||!rect.height)return;

          const style=getComputedStyle(node.parentElement);
          const fontSize=Math.max(4,parseFloat(style.fontSize||'10')*scaleY*.72);
          const x=(rect.left-pageRect.left)*scaleX;
          const y=(rect.bottom-pageRect.top)*scaleY-(fontSize*.15);

          pdf.setFont('helvetica',/700|800|900|bold/i.test(style.fontWeight)?'bold':'normal');
          pdf.setFontSize(fontSize);
          pdf.text(value,x,y,{maxWidth:Math.max(2,rect.width*scaleX)});
        });

        if(transparentState&&typeof pdf.setGState==='function'){
          pdf.setGState(new pdf.GState({opacity:1}));
        }
      }catch(error){
        console.warn('Selectable preview text layer was skipped:',error);
      }
    }

    async function downloadReviewedDocumentAsPng(){
      if(!currentDocumentReview||pdfBusy)return;
      if(currentDocumentReview.book)return BookPick.open('png');

      pdfBusy=true;
      const pngButton=$('documentPngButton');
      const pdfButton=$('documentDownloadButton');
      const oldPngText=pngButton?pngButton.textContent:'';
      if(pngButton){
        pngButton.disabled=true;
        pngButton.textContent='PREPARING PNG...';
      }
      if(pdfButton)pdfButton.disabled=true;
      showPdf('Starting automatic document capture...');

      try{
        await ensurePngLibrary();
        await ensureJapaneseDocumentFont();
        await waitReviewImages($('documentReviewPages'),12000);

        const pages=Array.from($('documentReviewPages').querySelectorAll('.pdfPage'));
        if(!pages.length)throw new Error('No document page is available to download.');

        const baseName=sanitizeDownloadName(
          currentDocumentReview.fileName||'MAHOUTOKORO_DOCUMENT.pdf',
          ''
        ).replace(/\.pdf$/i,'');
        const captureScale=3;

        if(pages.length===1){
          showPdf('Auto-capturing HD PNG...');
          const canvas=await createExactDocumentCapture(pages[0],captureScale);
          showPdf('Creating PNG file...');
          const blob=await canvasToBlob(canvas,'image/png');
          canvas.width=1;
          canvas.height=1;
          if(!blob||!blob.size)throw new Error('The generated PNG file is empty.');
          await triggerBlobDownload(blob,baseName+'.png');
          setStatus('HD PNG downloaded successfully using automatic capture.');
        }else{
          await ensureZipLibrary();
          const zip=new window.JSZip();

          for(let index=0;index<pages.length;index++){
            showPdf('Auto-capturing HD PNG page '+(index+1)+' of '+pages.length+'...');
            const canvas=await createExactDocumentCapture(pages[index],captureScale);
            const blob=await canvasToBlob(canvas,'image/png');
            canvas.width=1;
            canvas.height=1;
            if(!blob||!blob.size)throw new Error('PNG page '+(index+1)+' is empty.');

            const fileName=baseName+'_PAGE_'+String(index+1).padStart(2,'0')+'.png';
            zip.file(fileName,blob);
            if(index<pages.length-1)await delay(60);
          }

          showPdf('Packaging PNG pages...');
          const zipBlob=await withTimeout(
            zip.generateAsync({
              type:'blob',
              compression:'DEFLATE',
              compressionOptions:{level:6}
            }),
            30000,
            null
          );
          if(!zipBlob||!zipBlob.size)throw new Error('Unable to create the PNG ZIP file.');
          await triggerBlobDownload(zipBlob,baseName+'.zip');
          setStatus(pages.length+' HD PNG pages downloaded as ZIP using automatic capture.');
        }
      }catch(error){
        console.error(error);
        setStatus('PNG error: '+(error.message||error));
      }finally{
        if(pngButton){
          pngButton.disabled=false;
          pngButton.textContent=oldPngText||'DOWNLOAD AS PNG';
        }
        if(pdfButton)pdfButton.disabled=false;
        pdfBusy=false;
        hidePdf();
      }
    }

    async function buildSelectableAcademicPdf(pdf,payload,domPages){
      if(!payload||!payload.success)throw new Error('Invalid academic document payload.');

      const records=(payload.records||[]).filter(record=>record&&record.sourceAvailable!==false);
      if(!records.length)throw new Error('No academic records are available.');

      const firstDomPage=domPages&&domPages[0]?domPages[0]:null;
      const sharedAssets=await collectAcademicVectorAssets(firstDomPage);
      const isTranscript=String(payload.mode||'').toLowerCase()==='transcript';

      for(let index=0;index<records.length;index++){
        if(index>0)pdf.addPage('a4','portrait');
        showPdf('Building selectable PDF page '+(index+1)+' of '+records.length+'...');
        await drawAcademicVectorPage(pdf,payload,records[index],{
          isTranscript,
          pageNumber:index+1,
          totalPages:records.length,
          assets:sharedAssets
        });
      }
    }

    async function collectAcademicVectorAssets(pageElement){
      if(!pageElement)return {};
      const stamps=Array.from(pageElement.querySelectorAll('.stamp'));
      return {
        logo:await imageElementToDataUrl(pageElement.querySelector('.reportLogo'),{
          width:180,
          height:180,
          fit:'contain'
        }),
        photo:await imageElementToDataUrl(pageElement.querySelector('.pdfPhotoImage'),{
          width:320,
          height:380,
          fit:'cover',
          zoom:1.20,
          positionY:.16
        }),
        house:await imageElementToDataUrl(pageElement.querySelector('.pdfHouseLogoImage'),{
          width:160,
          height:160,
          fit:'contain'
        }),
        headmasterStamp:await imageElementToDataUrl(stamps[0],{
          width:190,
          height:190,
          fit:'contain'
        }),
        administrationStamp:await imageElementToDataUrl(stamps[1],{
          width:190,
          height:190,
          fit:'contain'
        })
      };
    }

    async function drawAcademicVectorPage(pdf,payload,record,settings){
      const pageWidth=pdf.internal.pageSize.getWidth();
      const pageHeight=pdf.internal.pageSize.getHeight();
      const student=payload.student||{};
      const assets=settings.assets||{};
      const margin=34;
      const contentWidth=pageWidth-(margin*2);
      const red=[142,17,24];
      const dark=[37,30,25];
      const gold=[201,168,119];
      const paper=[255,250,242];
      const muted=[112,91,72];

      pdf.setFillColor(...red);
      pdf.rect(0,0,pageWidth,8,'F');

      drawPdfImageOrPlaceholder(pdf,assets.logo,margin,18,52,52,'LOGO');

      const jpHeader=canvasTextData('魔 法 所',{
        fontSize:25,
        fontWeight:800,
        color:'#8e1118',
        padding:4
      });
      if(jpHeader)addImageContained(pdf,jpHeader,96,18,47,15);

      pdf.setFont('helvetica','bold');
      pdf.setFontSize(7.7);
      pdf.setTextColor(...red);
      pdf.text('- MAHOUTOKORO INSTITUTE OF SPIRIT AND MAGIC.',146,29);

      pdf.setFontSize(17.5);
      pdf.setTextColor(...dark);
      pdf.text(
        settings.isTranscript?'ACADEMIC TRANSCRIPT':'STUDENT ACADEMIC RECORD',
        96,
        52
      );
      pdf.setFont('helvetica','normal');
      pdf.setFontSize(7.6);
      pdf.setTextColor(...muted);
      pdf.text(
        settings.isTranscript
          ? 'Complete Transcript Summary'
          : 'Semester Result',
        96,
        66
      );

      pdf.setFillColor(...dark);
      pdf.roundedRect(pageWidth-145,19,111,50,7,7,'F');
      pdf.setTextColor(255,246,232);
      pdf.setFont('helvetica','bold');
      pdf.setFontSize(11.5);
      pdf.text(pdfAscii(record.semesterTitle||'-'),pageWidth-89.5,40,{align:'center'});
      pdf.setFontSize(7.5);
      pdf.text(pdfAscii(record.nenseiLabel||'-'),pageWidth-89.5,55,{align:'center'});

      pdf.setDrawColor(...gold);
      pdf.setLineWidth(1.2);
      pdf.line(margin,82,pageWidth-margin,82);

      const identityY=94;
      pdf.setFillColor(255,255,255);
      pdf.setDrawColor(...gold);
      pdf.roundedRect(margin,identityY,contentWidth,108,8,8,'FD');

      drawPdfImageOrPlaceholder(pdf,assets.photo,margin+8,identityY+7,80,94,'PHOTO');

      const detailX=margin+100;
      pdf.setFont('helvetica','bold');
      pdf.setFontSize(15.5);
      pdf.setTextColor(...red);
      pdf.text(pdfAscii(student.namaLatin||'-'),detailX,identityY+27,{maxWidth:270});

      const kanjiName=canvasTextData(student.namaKanji||'-',{
        fontSize:23,
        fontWeight:700,
        color:'#7a654f',
        padding:4
      });
      if(kanjiName)addImageContained(pdf,kanjiName,detailX,identityY+33,170,16,'left');

      const houseY=identityY+57;
      pdf.setFillColor(...paper);
      pdf.setDrawColor(209,177,132);
      pdf.roundedRect(detailX,houseY,contentWidth-108,39,6,6,'FD');
      drawPdfImageOrPlaceholder(pdf,assets.house,detailX+6,houseY+4,31,31,'HOUSE');

      pdf.setFont('helvetica','bold');
      pdf.setFontSize(6.5);
      pdf.setTextColor(...red);
      pdf.text('HOUSE',detailX+44,houseY+13);
      pdf.setFontSize(10.8);
      pdf.setTextColor(...dark);
      pdf.text(pdfAscii(student.asrama&&student.asrama.name||'-'),detailX+44,houseY+28);

      pdf.setFontSize(6.5);
      pdf.setTextColor(...red);
      pdf.text('SHOWN GRADE',pageWidth-margin-10,houseY+13,{align:'right'});
      pdf.setFontSize(10.8);
      pdf.setTextColor(...dark);
      pdf.text(pdfAscii(record.nenseiLabel||'-'),pageWidth-margin-10,houseY+28,{align:'right'});

      let y=214;
      const scoreCards=[
        ['TOTAL GP',appendUnit(record.totalGp,'GP')],
        ['TOTAL FHP',appendUnit(record.totalFhp,'FHP')],
        ['AVERAGE SCORE',record.averageNumberMark||'-']
      ];
      const scoreGap=8;
      const scoreWidth=(contentWidth-(scoreGap*2))/3;
      scoreCards.forEach((item,index)=>{
        const x=margin+(index*(scoreWidth+scoreGap));
        pdf.setFillColor(...paper);
        pdf.setDrawColor(...gold);
        pdf.roundedRect(x,y,scoreWidth,42,6,6,'FD');
        pdf.setFont('helvetica','bold');
        pdf.setFontSize(6.5);
        pdf.setTextColor(...muted);
        pdf.text(item[0],x+(scoreWidth/2),y+13,{align:'center'});
        pdf.setFontSize(14);
        pdf.setTextColor(...red);
        pdf.text(pdfAscii(item[1]),x+(scoreWidth/2),y+31,{align:'center'});
      });

      y=267;
      y=drawPdfSectionBar(pdf,'ACTIVITY PARTICIPATION',y,margin,contentWidth);
      const participation=record.participation||{};
      const participationItems=[
        ['QUIDDITCH',participation.quidditch],
        ['COMBAT',participation.combat],
        ['QUEST',participation.quest],
        ['SHIKEN',participation.shiken]
      ];
      const partGap=7;
      const partWidth=(contentWidth-(partGap*3))/4;
      participationItems.forEach((item,index)=>{
        const x=margin+(index*(partWidth+partGap));
        const state=item[1]||{code:'NO_SOURCE',label:'NO SOURCE DATA'};
        pdf.setFillColor(...paper);
        pdf.setDrawColor(216,188,148);
        pdf.roundedRect(x,y,partWidth,39,6,6,'FD');
        pdf.setFont('helvetica','normal');
        pdf.setFontSize(6.5);
        pdf.setTextColor(...muted);
        pdf.text(item[0],x+(partWidth/2),y+12,{align:'center'});
        pdf.setFont('helvetica','bold');
        pdf.setFontSize(7.2);
        const stateColor=state.code==='PARTICIPATED'
          ? [24,121,78]
          : state.code==='NOT_ELIGIBLE'
            ? [112,91,72]
            : [180,35,52];
        pdf.setTextColor(...stateColor);
        const stateLines=pdf.splitTextToSize(pdfAscii(state.label||'-'),partWidth-8);
        pdf.text(stateLines,x+(partWidth/2),y+26,{align:'center'});
      });

      y+=50;
      y=drawPdfSectionBar(pdf,'COMPLETE SUBJECT RESULTS',y,margin,contentWidth);

      const subjects=Array.isArray(record.subjects)?record.subjects:[];
      const kanjiImages=subjects.map(subject=>canvasTextData(subject.kanjiMark||'-',{
        fontSize:22,
        fontWeight:800,
        color:'#2a211a',
        padding:4
      }));

      if(typeof pdf.autoTable!=='function'){
        throw new Error('jsPDF AutoTable plugin is unavailable.');
      }

      pdf.autoTable({
        startY:y,
        margin:{left:margin,right:margin},
        tableWidth:contentWidth,
        head:[[
          'SUBJECT (科目)',
          'CLASS\n(60%)',
          'RAW EXAM\nSCORE',
          'EXAM SCORE\n(40%)',
          'SCORE IN\nNUMBER',
          'SCORE IN\nKANJI'
        ]],
        body:subjects.map(subject=>[
          pdfAscii(subject.name||'-'),
          pdfAscii(subject.nak||'-'),
          pdfAscii(subject.rawExam||'-'),
          pdfAscii(subject.shiken||'-'),
          pdfAscii(subject.numberMark||'-'),
          ''
        ]),
        theme:'grid',
        styles:{
          font:'helvetica',
          fontSize:7.2,
          cellPadding:4,
          textColor:dark,
          lineColor:gold,
          lineWidth:.45,
          fillColor:paper,
          valign:'middle',
          halign:'center',
          minCellHeight:29
        },
        headStyles:{
          fillColor:dark,
          textColor:[255,241,218],
          fontStyle:'bold',
          fontSize:6.2,
          minCellHeight:25
        },
        columnStyles:{
          0:{cellWidth:160,halign:'left',fontStyle:'bold'},
          1:{cellWidth:55},
          2:{cellWidth:68},
          3:{cellWidth:72},
          4:{cellWidth:67,fontStyle:'bold',textColor:red},
          5:{cellWidth:101}
        },
        didDrawCell:data=>{
          if(data.section==='body'&&data.column.index===5){
            const image=kanjiImages[data.row.index];
            if(image){
              const maxW=Math.max(12,data.cell.width-8);
              const maxH=Math.max(10,data.cell.height-8);
              addImageContained(pdf,image,data.cell.x+4,data.cell.y+4,maxW,maxH,'center');
            }
          }
        }
      });

      y=(pdf.lastAutoTable&&pdf.lastAutoTable.finalY||y)+10;
      y=drawPdfSectionBar(pdf,'SEMESTER OUTCOME',y,margin,contentWidth);

      const outcomeItems=[
        ['GRADE STATUS',record.gradeStatus||'-',gradePdfColor(record.gradeStatus)],
        ['RANKING RESULT',record.rankingResult||'-',rankPdfColor(record.rankingResult)],
        ['AVERAGE SCORE',record.averageNumberMark||'-',dark]
      ];
      outcomeItems.forEach((item,index)=>{
        const x=margin+(index*(scoreWidth+scoreGap));
        pdf.setFillColor(...paper);
        pdf.setDrawColor(...gold);
        pdf.roundedRect(x,y,scoreWidth,42,6,6,'FD');
        pdf.setFont('helvetica','normal');
        pdf.setFontSize(6.5);
        pdf.setTextColor(...muted);
        pdf.text(item[0],x+(scoreWidth/2),y+13,{align:'center'});
        pdf.setFont('helvetica','bold');
        pdf.setFontSize(9.2);
        pdf.setTextColor(...item[2]);
        const lines=pdf.splitTextToSize(pdfAscii(item[1]),scoreWidth-10);
        pdf.text(lines,x+(scoreWidth/2),y+29,{align:'center'});
      });

      y+=51;
      const remarksText=pdfAscii(record.remarks||'-');
      const remarksLines=pdf.splitTextToSize(remarksText,contentWidth-20);
      const remarksHeight=Math.max(42,22+(remarksLines.length*8));
      pdf.setFillColor(...paper);
      pdf.setDrawColor(...gold);
      pdf.roundedRect(margin,y,contentWidth,remarksHeight,6,6,'FD');
      pdf.setFont('helvetica','bold');
      pdf.setFontSize(6.5);
      pdf.setTextColor(...red);
      pdf.text('REMARKS / EXAMINATION ELIGIBILITY',margin+10,y+13);
      pdf.setFont('helvetica','normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(...dark);
      pdf.text(remarksLines,margin+10,y+27);

      y+=remarksHeight+24;
      const signatureCenters=[margin+(contentWidth*.25),margin+(contentWidth*.75)];
      const signatureData=[
        {
          role:'Mahoutokoro Headmaster',
          image:assets.headmasterStamp,
          name:'Ryoumen Sho'
        },
        {
          role:'MJP Report Administration',
          image:assets.administrationStamp,
          name:'Student Affairs Office'
        }
      ];

      signatureData.forEach((item,index)=>{
        const center=signatureCenters[index];
        pdf.setFont('helvetica','bold');
        pdf.setFontSize(7.2);
        pdf.setTextColor(...dark);
        pdf.text(item.role,center,y,{align:'center'});
        drawPdfImageOrPlaceholder(pdf,item.image,center-25,y+6,50,50,'HANKO');
        pdf.setFontSize(7);
        pdf.text(item.name,center,y+65,{align:'center'});
      });

      pdf.setDrawColor(...gold);
      pdf.line(margin,pageHeight-29,pageWidth-margin,pageHeight-29);
      pdf.setFont('helvetica','normal');
      pdf.setFontSize(6.5);
      pdf.setTextColor(...muted);
      let footer='MAHOUTOKORO - '+pdfAscii(payload.generatedDateLatin||'');
      if(settings.isTranscript){
        footer+=' - TRANSCRIPT PAGE '+settings.pageNumber+' / '+settings.totalPages;
      }
      pdf.text(footer,pageWidth/2,pageHeight-17,{align:'center'});
    }



    function drawPdfSectionBar(pdf,label,y,x,width){
      pdf.setFillColor(142,17,24);
      pdf.rect(x,y,width,19,'F');
      pdf.setFillColor(214,173,114);
      pdf.rect(x,y,5,19,'F');
      pdf.setFont('helvetica','bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(255,242,220);
      pdf.text(label,x+12,y+13);
      return y+27;
    }

    function drawPdfImageOrPlaceholder(pdf,imageData,x,y,width,height,label){
      if(imageData){
        try{
          const format=/^data:image\/jpe?g/i.test(imageData)?'JPEG':'PNG';
          pdf.addImage(imageData,format,x,y,width,height,undefined,'FAST');
          return;
        }catch(error){
          console.warn('PDF image skipped:',error);
        }
      }
      pdf.setDrawColor(201,168,119);
      pdf.setFillColor(239,230,216);
      pdf.rect(x,y,width,height,'FD');
      pdf.setFont('helvetica','bold');
      pdf.setFontSize(6);
      pdf.setTextColor(123,106,91);
      pdf.text(label||'IMAGE',x+(width/2),y+(height/2),{align:'center'});
    }

    function appendUnit(value,unit){
      const text=String(value==null||value===''?'-':value).trim();
      if(text==='-')return '-';
      return new RegExp(unit+'$','i').test(text)?text:text+' '+unit;
    }

    function gradePdfColor(value){
      const textValue=String(value||'').toUpperCase();
      if(textValue.includes('PROMOTED'))return [24,121,78];
      if(textValue.includes('RETAINED'))return [180,35,52];
      return [37,30,25];
    }

    function rankPdfColor(value){
      const textValue=String(value||'').toUpperCase();
      if(textValue.includes('1ST'))return [166,108,0];
      if(textValue.includes('2ND'))return [150,61,105];
      return [37,30,25];
    }

    function pdfAscii(value){
      return String(value==null?'':value)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g,'')
        .replace(/[–—−]/g,'-')
        .replace(/[“”]/g,'"')
        .replace(/[‘’]/g,"'")
        .replace(/[^\x20-\x7E]/g,'')
        .replace(/\s+/g,' ')
        .trim()||'-';
    }

    function addImageContained(pdf,dataUrl,x,y,maxWidth,maxHeight,align){
      if(!pdf||!dataUrl)return;
      try{
        const properties=pdf.getImageProperties(dataUrl);
        const sourceWidth=Math.max(1,Number(properties.width)||1);
        const sourceHeight=Math.max(1,Number(properties.height)||1);
        const ratio=Math.min(maxWidth/sourceWidth,maxHeight/sourceHeight);
        const width=Math.max(1,sourceWidth*ratio);
        const height=Math.max(1,sourceHeight*ratio);
        let drawX=x;
        if(align==='center')drawX=x+(maxWidth-width)/2;
        if(align==='right')drawX=x+maxWidth-width;
        const drawY=y+(maxHeight-height)/2;
        pdf.addImage(dataUrl,'PNG',drawX,drawY,width,height);
      }catch(error){
        console.warn('Unable to preserve Japanese text image ratio.',error);
        pdf.addImage(dataUrl,'PNG',x,y,maxWidth,maxHeight);
      }
    }

    async function ensureJapaneseDocumentFont(){
      if(!document.fonts)return;
      try{
        const requests=[];
        [400,500,600,700,800,900].forEach(weight=>{
          requests.push(document.fonts.load(weight+' 24px "League Spartan"','MAHOUTOKORO ACADEMIC RECORDS'));
        });
        [600,700,800,900].forEach(weight=>{
          requests.push(document.fonts.load(weight+' 24px "Cinzel"','MAHOUTOKORO ACADEMIC RECORDS'));
        });
        [400,500,600,700,800,900].forEach(weight=>{
          requests.push(document.fonts.load(weight+' 24px "Noto Sans JP"','魔法所 六島緋星 秀 良'));
        });
        await Promise.all(requests);
        const review=$('documentReviewPages');
        const scrolls=review?Array.from(review.querySelectorAll('.decreePage')):[];
        if(scrolls.length)await loadDecreeFonts(scrolls.map(page=>page.textContent).join(' '));
        await document.fonts.ready;
      }catch(error){
        console.warn('Document webfonts could not be fully preloaded.',error);
      }
    }

    function canvasTextData(value,options){
      const settings=options||{};
      const textValue=String(value==null?'':value).trim();
      if(!textValue)return '';

      const fontSize=Math.max(10,Number(settings.fontSize)||22);
      const padding=Math.max(2,Number(settings.padding)||4);
      const scale=2;
      const canvas=document.createElement('canvas');
      const context=canvas.getContext('2d');
      if(!context)return '';

      context.font=(settings.fontWeight||700)+' '+(fontSize*scale)+'px "Noto Sans JP", "Yu Gothic", "Hiragino Sans", "Meiryo", sans-serif';
      const measured=Math.ceil(context.measureText(textValue).width);
      canvas.width=Math.max(16,measured+(padding*scale*2));
      canvas.height=Math.ceil((fontSize*1.45*scale)+(padding*scale*2));

      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.font=(settings.fontWeight||700)+' '+(fontSize*scale)+'px "Noto Sans JP", "Yu Gothic", "Hiragino Sans", "Meiryo", sans-serif';
      ctx.textBaseline='middle';
      ctx.fillStyle=settings.color||'#2a211a';
      ctx.fillText(textValue,padding*scale,canvas.height/2);
      return canvas.toDataURL('image/png');
    }

    async function imageElementToDataUrl(image,options){
      if(!image||!image.complete||!image.naturalWidth||!image.naturalHeight)return '';
      const settings=options||{};
      const width=Math.max(16,Math.round(Number(settings.width)||image.naturalWidth));
      const height=Math.max(16,Math.round(Number(settings.height)||image.naturalHeight));
      const scale=2;
      const canvas=document.createElement('canvas');
      canvas.width=width*scale;
      canvas.height=height*scale;
      const context=canvas.getContext('2d');
      if(!context)return '';
      context.imageSmoothingEnabled=true;
      context.imageSmoothingQuality='high';

      const sourceWidth=image.naturalWidth;
      const sourceHeight=image.naturalHeight;
      const targetWidth=canvas.width;
      const targetHeight=canvas.height;
      const fit=settings.fit||'contain';
      const zoom=Math.max(.1,Number(settings.zoom)||1);
      const positionY=Math.min(1,Math.max(0,Number(settings.positionY)||.5));

      let drawScale=fit==='cover'
        ? Math.max(targetWidth/sourceWidth,targetHeight/sourceHeight)
        : Math.min(targetWidth/sourceWidth,targetHeight/sourceHeight);
      drawScale*=zoom;

      const drawWidth=sourceWidth*drawScale;
      const drawHeight=sourceHeight*drawScale;
      const drawX=(targetWidth-drawWidth)/2;
      const drawY=(targetHeight-drawHeight)*positionY;

      try{
        context.drawImage(image,drawX,drawY,drawWidth,drawHeight);
        return canvas.toDataURL('image/png');
      }catch(error){
        console.warn('Unable to convert image for PDF:',error);
        return '';
      }
    }

    function sanitizeDownloadName(value,extension){
      let name=String(value||'MAHOUTOKORO_DOCUMENT')
        .replace(/[^A-Za-z0-9._-]+/g,'_')
        .replace(/_+/g,'_');
      if(extension&& !name.toLowerCase().endsWith(extension.toLowerCase())){
        name=name.replace(/\.[A-Za-z0-9]+$/,'')+extension;
      }
      return name;
    }

    function canvasToBlob(canvas,type){
      return new Promise((resolve,reject)=>{
        canvas.toBlob(blob=>{
          if(blob)resolve(blob);
          else reject(new Error('Unable to create image file.'));
        },type||'image/png');
      });
    }

    function triggerBlobDownload(blob,fileName){
      return new Promise((resolve,reject)=>{
        try{
          if(!(blob instanceof Blob)||!blob.size){
            reject(new Error('Generated download file is empty.'));
            return;
          }

          const url=URL.createObjectURL(blob);
          const anchor=document.createElement('a');
          anchor.href=url;
          anchor.download=fileName;
          anchor.rel='noopener';
          anchor.style.position='fixed';
          anchor.style.left='-9999px';
          anchor.style.top='-9999px';
          document.body.appendChild(anchor);

          requestAnimationFrame(()=>{
            try{
              anchor.click();
              resolve();
            }catch(error){
              reject(error);
            }finally{
              setTimeout(()=>{
                anchor.remove();
                URL.revokeObjectURL(url);
              },60000);
            }
          });
        }catch(error){
          reject(error);
        }
      });
    }

    function delay(milliseconds){
      return new Promise(resolve=>setTimeout(resolve,milliseconds));
    }

    async function ensurePdfLibraries(){
      if(!(window.jspdf&&window.jspdf.jsPDF)){
        await loadExternalScript(
          [
            'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
            'https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
          ],
          'jspdf',
          8000
        );
      }

      const JsPdf=window.jspdf&&window.jspdf.jsPDF;
      if(!JsPdf)throw new Error('jsPDF library is unavailable.');
    }

    async function ensurePngLibrary(){
      if(!(window.htmlToImage&&typeof window.htmlToImage.toCanvas==='function')){
        await loadExternalScript(
          [
            'https://cdn.jsdelivr.net/npm/html-to-image@1.11.13/dist/html-to-image.js',
            'https://unpkg.com/html-to-image@1.11.13/dist/html-to-image.js'
          ],
          'html-to-image',
          8000
        );
      }
      if(!(window.htmlToImage&&typeof window.htmlToImage.toCanvas==='function')){
        throw new Error('SVG snapshot renderer is unavailable.');
      }
    }

    async function ensureZipLibrary(){
      if(!window.JSZip){
        await loadExternalScript(
          [
            'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
            'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'
          ],
          'jszip',
          8000
        );
      }
      if(!window.JSZip)throw new Error('JSZip library is unavailable.');
    }

    function loadScriptOnce(src,key,timeoutMs){
      const timeout=Math.max(2000,Number(timeoutMs)||8000);
      return new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        let settled=false;
        let timer=null;

        const finish=(error)=>{
          if(settled)return;
          settled=true;
          if(timer)clearTimeout(timer);
          script.onload=null;
          script.onerror=null;
          if(error){
            script.remove();
            reject(error);
          }else{
            script.dataset.loaded='true';
            resolve();
          }
        };

        script.src=src;
        script.async=true;
        script.dataset.runtimeLibrary=key;
        script.onload=()=>finish(null);
        script.onerror=()=>finish(new Error('Failed to load '+key+' from '+src+'.'));
        timer=setTimeout(()=>finish(new Error('Timed out loading '+key+' from '+src+'.')),timeout);
        document.head.appendChild(script);
      });
    }

    async function waitForExistingRuntimeScript(script,key,timeoutMs){
      if(!script)return false;
      if(script.dataset.loaded==='true')return true;

      const timeout=Math.max(1500,Number(timeoutMs)||5000);
      return await new Promise(resolve=>{
        let settled=false;
        let timer=null;
        const finish=value=>{
          if(settled)return;
          settled=true;
          if(timer)clearTimeout(timer);
          script.removeEventListener('load',onLoad);
          script.removeEventListener('error',onError);
          resolve(value);
        };
        const onLoad=()=>finish(true);
        const onError=()=>finish(false);
        script.addEventListener('load',onLoad,{once:true});
        script.addEventListener('error',onError,{once:true});
        timer=setTimeout(()=>finish(false),timeout);
      });
    }

    /*
     * Runtime libraries never wait forever. A stalled CDN is abandoned and
     * the next mirror is tried automatically.
     */
    async function loadExternalScript(srcOrList,key,timeoutMs){
      const timeout=Math.max(2000,Number(timeoutMs)||8000);
      const selector='script[data-runtime-library="'+key+'"]';
      const existing=document.querySelector(selector);
      if(existing){
        const loaded=await waitForExistingRuntimeScript(existing,key,Math.min(timeout,5000));
        if(loaded)return;
        existing.remove();
      }

      const candidates=Array.isArray(srcOrList)?srcOrList:[srcOrList];
      let lastError=null;
      for(let index=0;index<candidates.length;index++){
        try{
          await loadScriptOnce(candidates[index],key,timeout);
          return;
        }catch(error){
          lastError=error;
          console.warn(error);
        }
      }
      throw lastError||new Error('Failed to load '+key+'.');
    }


    function waitReviewImages(root,timeoutMs){
      const timeout=Math.max(1000,Number(timeoutMs)||10000);
      const started=Date.now();
      return new Promise(resolve=>{
        const check=()=>{
          const loading=Array.from(root.querySelectorAll('img[data-asset-state="loading"]'));
          if(!loading.length||Date.now()-started>=timeout){
            resolve();
            return;
          }
          setTimeout(check,100);
        };
        check();
      });
    }

    function showPdf(value){$('pdfOverlay').classList.remove('hidden');text('pdfText',value)}function hidePdf(){$('pdfOverlay').classList.add('hidden')}


    function applyTheme(theme){document.body.classList.remove('dorm-kosei','dorm-yamiyo','dorm-tsukiyomi');currentTheme=['kosei','yamiyo','tsukiyomi'].includes(theme)?theme:'front';if(currentTheme!=='front')document.body.classList.add('dorm-'+currentTheme);renderDecorations(currentTheme)}
    function renderDecorations(theme){
      const normalized=['kosei','yamiyo','tsukiyomi'].includes(theme)?theme:'front';
      renderPageDecorations_(normalized);
      renderHeroDecorations_(normalized);
    }

    function decorIsPhone_(){return Boolean(window.matchMedia&&window.matchMedia('(max-width: 768px)').matches)}
    function decorReducedMotion_(){return Boolean(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)}

    function renderPageDecorations_(theme){
      const box=$('backdrop');
      if(!box)return;
      box.innerHTML='';

      const mobileDataPage=theme!=='front'&&window.matchMedia&&window.matchMedia('(max-width: 768px)').matches;
      /* V158 — lighter ambience: fewer animated SVG layers, none on phones or with reduced motion. */
      /* V159 — page-wide falling ornaments removed; the hero keeps its talismans/petals. */
      const count=0;

      for(let i=0;i<count;i++){
        const e=document.createElement('span');
        const uid='page-'+theme+'-'+i;

        e.className='faller'+(theme==='front'?' magicalTalisman':'');
        e.style.left=random(-4,97)+'%';
        if(theme==='front')e.style.top=random(-18,8)+'%';
        e.style.setProperty('--s',random(theme==='front'?86:68,theme==='front'?190:156)+'px');
        e.style.setProperty('--o',random(theme==='front'?.07:(mobileDataPage?.11:.06),theme==='front'?.18:(mobileDataPage?.24:.17)));
        e.style.setProperty('--d',random(15,27)+'s');
        e.style.setProperty('--delay',-random(0,27)+'s');
        e.style.setProperty('--x1',random(-110,110)+'px');
        e.style.setProperty('--x2',random(-145,145)+'px');
        e.style.setProperty('--r1',random(-380,380)+'deg');
        e.style.setProperty('--r2',random(-920,920)+'deg');
        e.innerHTML=theme==='front'?scrollSvg(uid):flowerSvg(theme,uid);

        box.appendChild(e);
      }
    }

    function renderHeroDecorations_(theme){
      const box=$('heroBackdrop');
      if(!box)return;
      box.innerHTML='';

      const count=decorReducedMotion_()?0:(decorIsPhone_()?0:(theme==='front'?6:6));

      for(let i=0;i<count;i++){
        const e=document.createElement('span');
        const uid='hero-'+theme+'-'+i;
        const useLeftSide=i%2===0;
        const left=useLeftSide?random(1,24):random(76,96);

        e.className='heroFaller'+(theme==='front'?' magicalTalisman':'');
        e.style.left=left+'%';
        if(theme==='front')e.style.top=random(-10,16)+'%';
        e.style.setProperty('--s',random(theme==='front'?62:44,theme==='front'?118:86)+'px');
        e.style.setProperty('--o',1);
        e.style.setProperty('--d',random(10,17)+'s');
        e.style.setProperty('--delay',-random(0,17)+'s');
        e.style.setProperty('--x1',random(-36,36)+'px');
        e.style.setProperty('--x2',random(-52,52)+'px');
        e.style.setProperty('--r1',random(-300,300)+'deg');
        e.style.setProperty('--r2',random(-720,720)+'deg');
        e.innerHTML=theme==='front'?scrollSvg(uid):flowerSvg(theme,uid);

        box.appendChild(e);
      }
    }
    function scrollSvg(i){
      return '<svg viewBox="0 0 84 132" xmlns="http://www.w3.org/2000/svg">'+
        '<defs>'+ 
          '<linearGradient id="tp'+i+'" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff7d6"/><stop offset=".42" stop-color="#ead9a8"/><stop offset="1" stop-color="#b99158"/></linearGradient>'+ 
          '<linearGradient id="ti'+i+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffdd8a"/><stop offset=".5" stop-color="#fff7c8"/><stop offset="1" stop-color="#e09b3b"/></linearGradient>'+ 
          '<radialGradient id="tg'+i+'"><stop stop-color="#fff0d0" stop-opacity=".82"/><stop offset=".42" stop-color="#d3ad79" stop-opacity=".42"/><stop offset="1" stop-color="#d3ad79" stop-opacity="0"/></radialGradient>'+ 
          '<filter id="tf'+i+'" x="-90%" y="-70%" width="280%" height="240%"><feGaussianBlur stdDeviation="3.8" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>'+ 
          '<filter id="ts'+i+'" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#d3ad79" flood-opacity=".58"/><feDropShadow dx="0" dy="0" stdDeviation="2" flood-color="#fff0d0" flood-opacity=".72"/></filter>'+ 
        '</defs>'+ 
        '<ellipse cx="42" cy="66" rx="38" ry="55" fill="url(#tg'+i+')" opacity=".42" filter="url(#tf'+i+')"/>'+ 
        '<g filter="url(#ts'+i+')" transform="rotate(-2 42 66)">'+ 
          '<path d="M19 8Q42 2 65 8L69 116Q43 126 15 116Z" fill="url(#tp'+i+')" stroke="#a43b37" stroke-width="2.2"/>'+ 
          '<path d="M23 14Q42 10 61 14L63 110Q43 116 21 110Z" fill="none" stroke="#c5433d" stroke-width="1.4" stroke-dasharray="3 2" opacity=".9"/>'+ 
          '<path d="M17 9L10 17L17 25M67 9L74 17L67 25M15 113L8 120L17 124M69 113L76 120L67 125" fill="none" stroke="#f2bf68" stroke-width="1.8"/>'+ 
          '<circle cx="42" cy="22" r="6.5" fill="#9d1d27" stroke="#f0c675" stroke-width="1.5"/>'+ 
          '<path d="M37 22L42 17L47 22L42 27Z" fill="#ffe9a8"/>'+ 
          '<text x="42" y="51" text-anchor="middle" font-family="Noto Sans JP,serif" font-size="17" font-weight="900" fill="#851c25">魔</text>'+ 
          '<text x="42" y="72" text-anchor="middle" font-family="Noto Sans JP,serif" font-size="17" font-weight="900" fill="#851c25">法</text>'+ 
          '<text x="42" y="93" text-anchor="middle" font-family="Noto Sans JP,serif" font-size="17" font-weight="900" fill="#851c25">所</text>'+ 
          '<path d="M27 101Q42 94 57 101M29 106Q42 100 55 106" fill="none" stroke="url(#ti'+i+')" stroke-width="1.5" stroke-linecap="round"/>'+ 
        '</g>'+ 
        '<g fill="#fff0d0" opacity=".78">'+ 
          '<circle cx="8" cy="42" r="1.4"/><circle cx="74" cy="35" r="1.1"/><circle cx="72" cy="92" r="1.5"/><circle cx="13" cy="103" r="1"/>'+ 
          '<path d="M7 67l2 4 4 2-4 2-2 4-2-4-4-2 4-2z"/><path d="M76 61l1.5 3 3 1.5-3 1.5-1.5 3-1.5-3-3-1.5 3-1.5z"/>'+ 
        '</g>'+ 
      '</svg>';
    }
    function flowerSvg(theme,i){
      if(theme==='kosei'){
        let petals='';
        for(let x=0;x<18;x++){
          petals+='<ellipse cx="32" cy="11" rx="4.7" ry="13.5" fill="url(#p'+i+')" stroke="#bd6b00" stroke-width=".6" transform="rotate('+(x*20)+' 32 32)"/>';
        }
        return '<svg viewBox="0 0 64 64"><defs><linearGradient id="p'+i+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff6a3"/><stop offset=".35" stop-color="#ffe15a"/><stop offset=".72" stop-color="#f4ad13"/><stop offset="1" stop-color="#c96a00"/></linearGradient></defs>'+petals+'<circle cx="32" cy="32" r="14" fill="#5b3218" stroke="#c97805"/></svg>';
      }

      if(theme==='yamiyo'){
        return '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">'+
          '<defs>'+ 
            '<radialGradient id="yrBloom'+i+'" cx="38%" cy="28%" r="76%"><stop offset="0" stop-color="#f0c9ed"/><stop offset=".34" stop-color="#b96ac2"/><stop offset=".7" stop-color="#71337f"/><stop offset="1" stop-color="#2d1138"/></radialGradient>'+ 
            '<linearGradient id="yrPetal'+i+'" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#d99cda"/><stop offset=".52" stop-color="#8d449d"/><stop offset="1" stop-color="#3b1649"/></linearGradient>'+ 
            '<linearGradient id="yrLeaf'+i+'" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#4d2858"/><stop offset=".48" stop-color="#241129"/><stop offset="1" stop-color="#08050b"/></linearGradient>'+ 
            '<filter id="yrShadow'+i+'" x="-35%" y="-35%" width="170%" height="170%"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#050207" flood-opacity=".78"/><feDropShadow dx="0" dy="0" stdDeviation="1.6" flood-color="#8d4da5" flood-opacity=".22"/></filter>'+ 
          '</defs>'+ 
          '<g filter="url(#yrShadow'+i+')">'+
            /* dark leaves sit directly beneath the bloom; no stem */
            '<path d="M33 59C20 54 10 58 7 70C20 75 32 70 41 60C38 59 36 59 33 59Z" fill="url(#yrLeaf'+i+')" stroke="#100914" stroke-width="1.3"/>'+ 
            '<path d="M8 69C19 65 29 62 39 60" fill="none" stroke="#693b73" stroke-width=".9" opacity=".68"/>'+ 
            '<path d="M67 59C80 54 90 58 93 70C80 75 68 70 59 60C62 59 64 59 67 59Z" fill="url(#yrLeaf'+i+')" stroke="#100914" stroke-width="1.3"/>'+ 
            '<path d="M92 69C81 65 71 62 61 60" fill="none" stroke="#693b73" stroke-width=".9" opacity=".68"/>'+ 
            '<path d="M39 58L32 68L47 63L50 72L55 63L69 68L61 57Z" fill="#211025" stroke="#0d0710" stroke-width="1"/>'+ 
            /* full rose bloom */
            '<path d="M50 65C32 66 20 55 21 40C22 24 34 14 48 17C61 11 77 20 80 35C83 51 70 64 50 65Z" fill="url(#yrBloom'+i+')" stroke="#32113d" stroke-width="1.5"/>'+ 
            '<path d="M23 40C29 27 40 24 50 31C42 34 37 43 39 54C31 52 24 47 23 40Z" fill="url(#yrPetal'+i+')" stroke="#4a1b58" stroke-width="1"/>'+ 
            '<path d="M77 37C70 26 59 24 49 31C59 34 65 43 62 54C70 51 76 45 77 37Z" fill="url(#yrPetal'+i+')" stroke="#4a1b58" stroke-width="1"/>'+ 
            '<path d="M38 19C48 16 58 22 60 32C52 29 43 32 38 41C34 33 34 25 38 19Z" fill="#c47acb" stroke="#552063" stroke-width="1"/>'+ 
            '<path d="M35 54C39 42 48 36 59 39C53 44 52 52 56 59C48 61 40 59 35 54Z" fill="#7e378e" stroke="#43164f" stroke-width="1"/>'+ 
            '<path d="M63 54C59 44 50 40 43 43C49 45 53 51 50 58C56 59 60 58 63 54Z" fill="#a85cb3" stroke="#4a1b58" stroke-width="1"/>'+ 
            '<path d="M43 40C45 32 55 29 61 35C66 40 62 48 56 50C58 46 57 42 53 40C49 38 45 40 43 44C40 48 43 53 48 54" fill="none" stroke="#e0a6dd" stroke-width="3" stroke-linecap="round"/>'+ 
            '<path d="M47 41C50 36 57 37 59 42C60 47 56 50 52 50C55 48 56 45 54 43C52 41 49 42 47 44Z" fill="#52205f"/>'+ 
          '</g>'+ 
        '</svg>';
      }

      let petals='';
      [0,72,144,216,288].forEach(angle=>{
        petals+='<path d="M0-6C-8-9-14-17-9-25C-5-32 3-33 8-27C14-20 8-11 0-6Z" fill="url(#k'+i+')" transform="rotate('+angle+')"/>';
      });
      return '<svg viewBox="0 0 64 64"><defs><radialGradient id="k'+i+'"><stop stop-color="#fff"/><stop offset=".48" stop-color="#ffe9f2"/><stop offset="1" stop-color="#dc84a8"/></radialGradient></defs><g transform="translate(32 32)">'+petals+'<circle r="6.6" fill="#fff3cf"/></g></svg>';
    }
    function random(a,b){return Math.random()*(b-a)+a}function cache(url){const value=String(url||'');if(/^data:|^blob:/i.test(value))return value;return value+(value.includes('?')?'&':'?')+'v='+Date.now()}
/*
 * CORS-SAFE IMAGE PROXY (V47 FIX)
 * --------------------------------
 * Images used inside the captured PDF/PNG document (student photo, ID card,
 * house crest, hanko stamps, watermark logo) are hosted on Google Drive.
 * Drive's `thumbnail`/`uc` endpoints do not reliably send
 * `Access-Control-Allow-Origin`, so when the browser-native SVG snapshot
 * engine (html-to-image) draws them onto a <canvas>, the canvas becomes
 * "tainted" and canvas.toDataURL()/toBlob() throws a SecurityError,
 * silently breaking BOTH the PDF and PNG downloads.
 *
 * Routing these specific images through images.weserv.nl (a public,
 * read-only image proxy that always answers with
 * `Access-Control-Allow-Origin: *`) removes the taint risk without
 * changing how the images look. This wrapper is only applied to the
 * document/report image pipeline, not to the normal profile page images,
 * so on-page rendering is unaffected.
 */
function corsSafeImageUrl(url){
  const value=String(url||'');
  if(!value||/^data:|^blob:|^https:\/\/([\w-]+\.github\.io|raw\.githubusercontent\.com)\//i.test(value))return value;
  try{
    const stripped=value.replace(/^https?:\/\//i,'');
    return 'https://images.weserv.nl/?url='+encodeURIComponent(stripped)+'&default='+encodeURIComponent(value);
  }catch(error){
    return value;
  }
}

/* =========================================================
   V189 — SITE TEXT, OWN PHOTOS
   - SiteText: titles, descriptions and requirements an administrator can
     change. Only what was changed is stored (tab SITE TEXT); everything else
     keeps the wording below. Desktop and phone wording are kept apart; the
     administrator chooses which one to edit.
   - PhotoStudio: a signed-in student chooses their own photo. It is placed on
     top of the original from PENDATAAN GAKUSEI, which is never touched, so
     removing it simply shows the original again (tab FOTO SISWA).
   Both need the addition to the Apps Script. Until its two tabs exist, the
   photo button stays away and all wording is the original.
   ========================================================= */
const SiteBackend=(()=>{
  async function send(params,timeout){
    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),timeout||30000):null;
    try{
      const body=new URLSearchParams();
      Object.keys(params).forEach(key=>body.set(key,String(params[key]==null?'':params[key])));
      const response=await fetch(SOA_PORTAL_CONFIG.API_URL,{method:'POST',body,redirect:'follow',cache:'no-store',credentials:'omit',signal:controller?controller.signal:undefined});
      if(!response.ok)throw new Error('The server is not answering ('+response.status+').');
      let result=null;
      try{result=JSON.parse(await response.text())}catch(error){throw new Error('The server sent an unreadable answer.')}
      if(!result||result.success!==true)throw new Error(result&&result.message||'The server did not accept this.');
      return result;
    }catch(error){
      if(error&&error.name==='AbortError')throw new Error('The server took too long to answer.');
      if(error instanceof TypeError)throw new Error('The server cannot be reached. Check your connection.');
      throw error;
    }finally{if(timer)clearTimeout(timer)}
  }
  return{
    guest:(action,params,timeout)=>send(Object.assign({action},params),timeout),
    /* a session that has run out is renewed once, without asking for the password */
    student:async(action,params,timeout)=>{
      const go=()=>send(Object.assign({action,token:StudentPortalAuth.token()},params),timeout);
      try{return await go()}catch(error){if(/login has ended|log in again/i.test(error.message)&&await StudentPortalAuth.renew())return go();throw error}
    },
    admin:(action,params,timeout)=>send(Object.assign({action,password:AcademicPublicationControl.getAdminPasswordForBackend()},params),timeout)
  };
})();

const SiteText=(()=>{
  const STORE='mahoutokoro-site-text-v1',HOLD_MS=180000;
  /* [key, label, kind, original, where, place]
     where: 'desktop', 'phone' or '' for both.
     place: these are found on the page by their original wording inside that
     part of it (see "swap" below); the others are asked for with get().
     {words} in an original are filled in by the site: "See {semester} Point Log".
     store: the row of SITE TEXT when it is not the key of the group itself. */
  const D='desktop',M='phone',MENU='#generalMenuPanel',ACC='#apAccountBody',PROMO='#promotionModal',DATA='#studentProfilePanel,.rightColumn',ACAD='#academicCardPanel',FACT='#apPages dt',JOUR='#asJourney',LOGIN='#studentLoginModal',SHEET='#apPages .apSheet',PHOTO='.phStudio',HEADS=' .gradRowHead',PICK='[data-choose]',COPY='.cpOptions',LIFE='#resultSection,#asJourney';
  const GROUPS=[
    {key:'home',name:'Home',about:'Everything on the home page',fields:[
      ['small','Small line above the site title','line',"魔法所's",'','.eyebrow,.apGate'],
      ['title1','Site title, first word','line','GAKUSEI',D,'.mainTitle'],
      ['title2','Site title, second word','line','DATABASE',D,'.mainTitle'],
      ['siteTitle','Site title','line','Gakusei Database',M,'.apGate'],
      ['searchDesk','Words inside the search box','line','Type your Gakusei ID number',D,'#idInput'],
      ['searchGo','Search button','line','SEARCH DATA',D,'#searchButton'],
      ['searchPhone','Words inside the search box','line','Name or Gakusei ID',M,'.apGate,#apSearchInput'],
      ['note','Line under the search box','text','データは、学校システムに登録されている識別番号に基づいて表示されます。',D],
      ['round1','First round button','line','Promotion',M,'.apMenu'],
      ['round2','Second round button','line','Graduated',M,'.apMenu'],
      ['round3','Third round button, logged out','line','Login',M,'.apMenu'],
      ['round4','Third round button, logged in','line','Account',M,'.apMenu'],
      ['topTitle','Ranking heading','line','Top of the semester',M],
      ['topLink','Link beside the ranking heading','line','Full ranking',M,'#apHomeBody'],
      ['allTitle','Student list heading','line','See all Gakusei',M],
      ['rosterSmall','Small line above the student list','line','CURRENT STUDENT REGISTER',D,'#gakuseiRoster'],
      ['rosterTitle','Student list title','line','ALL GAKUSEI',D],
      ['rosterText','Student list description','text','Every current student of Mahoutokoro. Choose a house to open its list.',D]]},
    {key:'menu',store:'home',name:'General Menu',about:'The menu in the top right corner',fields:[
      ['menuHome','Home button','line','HOME',D,'#homeButton'],
      ['menuButton','Menu button','line','GENERAL',D,'#generalMenuButton'],
      ['menuPromo','Promotion Recap','line','NENSEI PROMOTION RECAP',D,MENU],
      ['menuPromoText','Promotion Recap, second line','line','Published-semester promotion and retention results',D,MENU],
      ['menuGrad','Graduated Gakusei','line','GRADUATED GAKUSEI',D,MENU],
      ['menuGradText','Graduated Gakusei, second line','line','Alumni register grouped by graduation cohort',D,MENU],
      ['menuLogin','Student login','line','LOGIN AS GAKUSEI',D,MENU],
      ['menuLoginText','Student login, second line','line','Authenticate your ID to access eligible SOA requests',D,MENU],
      ['menuSession','Student login, when logged in','line','GAKUSEI SESSION',D,MENU],
      ['menuAdmin','Admin login','line','LOGIN AS ADMIN',D,MENU],
      ['menuAdminText','Admin login, second line','line','For administrators and the developer',D,MENU],
      ['menuOut','Log out','line','LOG OUT',D,MENU]]},
    {key:'search',store:'home',name:'Search',about:'What opens under the search box',fields:[
      ['sRecent','Recent heading','line','Recent searches',M,'#apFind'],
      ['sClear','Button that empties the list','line','Clear',M,'#apFind'],
      ['sHint','Hint before typing','text','Type a name, kanji, Gakusei ID or X username.',M,'#apFind'],
      ['sFound','Number of matches','line','{count} matches',M,'#apFind'],
      ['sAlumni','Word beside an alumnus','line','Alumni',M,'#apFind']]},
    {key:'list',store:'home',name:'Student List',about:'The list of every student and its copy options',fields:[
      ['lAll','All students','line','All Gakusei','','#gakuseiRoster .rstName,#gakuseiRoster .rstTabs,.apRoster .apBar,.apRoster .apChips'],
      ['lSelect','Select button','line','Select','',PICK],
      ['lDone','Button while selecting','line','Done','',PICK],
      ['lClear','Clear button','line','Clear','',PICK],
      ['lOptions','Copy window: title','line','Copy options',M,'.cpSheet h2'],
      ['lWhat','Copy: first heading','line','What to copy','',COPY],
      ['lHint','Copy: hint','text','Tick more than one to put them on one line, in the order you tick them.','',COPY],
      ['lUser','Copy: username','line','Username','',COPY],
      ['lName','Copy: name','line','Name','',COPY],
      ['lId','Copy: ID','line','Gakusei ID','',COPY],
      ['lKanji','Copy: kanji switch','line','Include kanji','',COPY],
      ['lLayout','Copy: layout heading','line','Layout','',COPY],
      ['lDown','Copy: first layout','line','One per line','',COPY],
      ['lSide','Copy: second layout','line','Side by side','',COPY],
      ['lBetween','Copy: heading between the parts','line','Between them','',COPY],
      ['lPreview','Copy: preview heading','line','Preview','',COPY]]},
    {key:'ranking',name:'GP Ranking',about:'Titles and explanation of the ranking',fields:[
      ['small','Small line above the title','line','CURRENT SEMESTER LIVE STANDINGS',D,'#gpRankingSection'],
      ['title','Title','line','STUDENT GP RANKING',D],
      ['phoneTitle','Title','line','GP Ranking',M,'[data-ap-screen="ranking"] .apBar'],
      ['text','Explanation','text','This ranking is determined entirely by accumulated GP and does not necessarily determine the final Best Student of the Semester result.'],
      ['score','Words above the points','line','TOTAL GP',D,'#gpRankingContent'],
      ['live','Time of the last update','line','Live update: {time} • {count} students',D,'#gpRankingUpdated'],
      ['phoneAll','All tab','line','All',M,'#apRankChips'],
      ['phoneSearch','Search button at the bottom','line','Search name or Gakusei ID',M,'.apDock']]},
    {key:'profile',store:'ranking',name:'Student Data',about:'Profile and point log of a student',fields:[
      ['pId','Gakusei ID','line','Gakusei ID Number',D,DATA],
      ['pUser','X username','line','X Username',D,DATA],
      ['pGrade','Grade','line','Current Grade',D,DATA],
      ['pBirth','Date of birth','line','Date of Birth',D,DATA],
      ['pMoney','Balance','line','Finance Balance',D,DATA],
      ['pJobs','Occupations','line','Side Occupations',D,DATA],
      ['pCard','ID card heading','line','Gakusei ID Card / Nametag',D,DATA],
      ['pCardOpen','ID card button','line','OPEN ID CARD / NAMETAG',D,DATA],
      ['pLog','Point log heading','line','Student Point Log',D,DATA],
      ['pLogText','Point log description','text','Only point logs from the current semester are displayed.',D,DATA],
      ['pGp','GP total','line','Total GP',D,DATA],
      ['pRp','RP total','line','Total RP',D,DATA],
      ['pFhp','FHP total','line','Total FHP',D,DATA],
      ['pActivity','Point log, second heading','line','Current Semester Activity',D,DATA],
      ['qTranscript','Academic records link','line','See Academic Records',M,'#asTranscript'],
      ['qMoney','Balance tile','line','Balance',M,'#asTiles'],
      ['qCard','ID card tile','line','ID Card',M,'#asTiles'],
      ['qCard2','ID card tile, second line','line','Nametag',M,'#asTiles'],
      ['qProfile','Profile tile','line','Profile',M,'#asTiles'],
      ['qProfile2','Profile tile, second line','line','Detail',M,'#asTiles'],
      ['qDetail','Profile page title','line','Profile Detail',M,'#apPages .apBar'],
      ['qName','Profile page: name','line','Name',M,FACT],
      ['qKanji','Profile page: kanji','line','Kanji',M,FACT],
      ['qId','Profile page: ID','line','Gakusei ID',M,FACT],
      ['qHouse','Profile page: house','line','House',M,FACT],
      ['qGrade','Profile page: grade','line','Current grade',M,FACT],
      ['qStatus','Profile page: status','line','Status',M,FACT],
      ['qRank','Profile page: rank','line','Current rank',M,FACT],
      ['qBirth','Profile page: date of birth','line','Date of birth',M,FACT],
      ['qUser','Profile page: X username','line','X username',M,FACT],
      ['qJobs','Profile page: occupations','line','Side Occupations',M,'#apPages .apHead'],
      ['qCardTitle','ID card page title','line','ID Card / Nametag',M,'#apPages .apBar'],
      ['qCardOpen','ID card page button','line','Open ID card / nametag',M,'#apPages'],
      ['qLog','Point log page: title','line','{semester} Point Log',M,'.asPointPage .apBar'],
      ['qGp','Point log page: GP total','line','Total GP',M,'.asPointPage'],
      ['qRp','Point log page: RP total','line','Total RP',M,'.asPointPage'],
      ['qFhp','Point log page: FHP total','line','Total FHP',M,'.asPointPage'],
      ['qAll','Point log page: All tab','line','All',M,'.asPointPage .apChips'],
      ['qHonours','Achievements page: title','line','{semester} Achievements',M,'.asHonourPage .apBar']]},
    {key:'academic',store:'promotion',name:'Academic Records',about:'The semesters on a student page',fields:[
      ['aTitle','Heading','line','Academic Records',D,ACAD],
      ['aText','Description','text','From the first recorded semester through the latest semester.',D,ACAD],
      ['aCount','Number of semesters','line','{count} RECORDED',D,'#academicCount'],
      ['aTranscript','Academic records button','line','VIEW ACADEMIC RECORDS',D,ACAD],
      ['aNote','Note about the report card','text','Untuk melihat rapor, klik View Academic Records.',D,ACAD],
      ['aStatus','Grade status','line','Grade Status',D,ACAD],
      ['aRank','Ranking result','line','Ranking Result',D,ACAD],
      ['aActivity','Activities','line','Activity Participation',D,ACAD],
      ['aYes','Activity: took part','line','PARTICIPATED',D,ACAD],
      ['aNo','Activity: did not take part','line','NOT PARTICIPATED',D,ACAD],
      ['aNever','Activity: not eligible','line','NOT ELIGIBLE',D,ACAD],
      ['aSubjects','Subjects heading','line','Subject Results',D,ACAD],
      ['aNumber','Number column','line','Score in Number',D,ACAD],
      ['aKanji','Kanji column','line','Score in Kanji',D,ACAD],
      ['aHonours','Achievements heading','line','Semester Achievements',D,ACAD],
      ['aNoHonours','No achievements','text','No achievement recorded for this semester.',D,ACAD],
      ['bNow','Mark of the current semester','line','Current semester',M,JOUR],
      ['bWaiting','No results yet','text','No published results for this semester yet.',M,JOUR],
      ['bLog','Point log button','line','See {semester} Point Log',M,JOUR],
      ['bNever','Activity: not eligible','line','Not eligible',M,JOUR],
      ['bNote','Note about the report card','text','Untuk melihat rapor, cek Academic Records.',M,JOUR],
      ['bHonours','Achievements button','line','See Achievements',M,JOUR]]},
    {key:'soa',name:'SOA',about:'Where students apply for SOA',preview:true,fields:[
      ['text','Description','text',''],
      ['rules','Requirements','list',[]],
      ['retained','Message for a retained semester','text','Pada semester ini, Gakusei berstatus RETAINED, jadi tidak ada opsi SOA.'],
      ['column','Heading of the SOA column','line','SOA',D,ACAD],
      ['apply','Apply button','line','APPLY SOA',D,ACAD],
      ['cancel','Cancel button','line','CANCEL APPLY',D,ACAD],
      ['open','Button on the semester','line','Apply SOA',M,JOUR],
      ['sheet','Title of the list','line','SOA for {semester}',M,SHEET],
      ['row','Apply button beside a subject','line','Apply',M,SHEET],
      ['done','Button that closes the list','line','Done',M,SHEET],
      ['noteOpen','Note under the list, SOA open','text','You can cancel a request as long as it has not passed.',M,SHEET],
      ['noteShut','Note under the list, SOA closed','text','New SOA requests are closed at the moment.',M,SHEET]]},
    {key:'photo',name:'Change Photo',about:'What students read before choosing a photo',preview:true,fields:[
      ['title','Title','line','Change Photo'],
      ['text','Description','text','Your photo appears on your record, the rankings and every school document.'],
      ['rules','Requirements','list',['Use your own character, one person only','Face clearly visible and facing forward','No frames, text or heavy filters']],
      ['choose','Choose button','line','Choose Photo','',PHOTO],
      ['original','Original photo button','line','Use Original Photo','',PHOTO],
      ['later','Button that leaves the window','line','Not Now','',PHOTO],
      ['closeOwn','Button that leaves the window, own photo in use','line','Close','',PHOTO],
      ['shut','Note when photo changes are closed','text','Photo changes are closed at the moment.','',PHOTO],
      ['adjust','Title while adjusting','line','Adjust Photo','',PHOTO],
      ['looks','Line under the small previews','line','How it looks on your record, documents and lists','',PHOTO],
      ['send','Save button','line','Save Photo','',PHOTO],
      ['another','Choose another button','line','Choose Another','',PHOTO],
      ['removeText','Question before going back to the original','text','Your own photo will be removed and the original from the school system will be shown again.','',PHOTO],
      ['removeYes','Yes button','line','Yes, Use Original','',PHOTO],
      ['removeNo','No button','line','Keep My Photo','',PHOTO]]},
    {key:'login',name:'Gakusei Login',about:'The login page of students',fields:[
      ['small','Small line above the title','line','MAHOUTOKORO • GAKUSEI AUTHENTICATION',D,LOGIN],
      ['title','Title','line','Gakusei Login'],
      ['text','Description','text','Login with the ID and password registered in the school system. You can then change your photo and use SOA on your own record.'],
      ['idLabel','Label of the ID','line','Gakusei ID','',LOGIN+' label'],
      ['idHint','Words inside the ID box','line','Enter your Gakusei ID','','#studentLoginIdInput'],
      ['passLabel','Label of the password','line','Password','',LOGIN+' label'],
      ['passHint','Words inside the password box','line','Enter your password','','#studentLoginPasswordInput'],
      ['button','Login button','line','LOGIN','','#studentLoginSubmitButton'],
      ['inSmall','Logged in: small line','line','AUTHENTICATED GAKUSEI SESSION','','#studentSessionView'],
      ['inText','Logged in: description','text','SOA is available only on this exact student record, for PROMOTED semesters with C / 良 (Ryō) or D / 可 (Ka).','','#studentSessionView'],
      ['inPhoto','Logged in: photo button','line','CHANGE PHOTO','','#studentSessionView'],
      ['inOut','Logged in: log out button','line','LOG OUT','','#studentSessionView'],
      ['close','Close button','line','CLOSE','',LOGIN]]},
    {key:'account',store:'login',name:'Account',about:'The Account page',fields:[
      ['accTitle','Page title','line','Account',M,'[data-ap-screen="account"] .apBar'],
      ['accCard','Card title, logged out','line','Gakusei session',M,ACC],
      ['account','Card description, logged out','text','Sign in to change your photo and use SOA requests on your own record.',M],
      ['accShut','Logged in, SOA closed','line','{id} · SOA applications are closed',M,ACC],
      ['accOn','Logged in, SOA open','line','{id} · SOA applications are open',M,ACC],
      ['accLogin','Login button','line','Login as Gakusei',M,ACC],
      ['accOpen','Button when logged in','line','Open my record',M,ACC],
      ['accPhoto','Line under Change Photo','line','Choose the photo on your record',M,ACC],
      ['accSession','Session row','line','Session details',M,ACC],
      ['accSessionText','Session row, second line','line','What this session can do',M,ACC],
      ['accAdmin','Admin row','line','Login as Admin',M,ACC],
      ['accAdminText','Admin row, second line','line','For administrators and the developer',M,ACC],
      ['accOut','Log out row','line','Log out',M,ACC],
      ['accOutText','Log out row, second line','line','End the active session',M,ACC]]},
    {key:'promotion',name:'Promotion Recap',about:'The promotion window',fields:[
      ['title','Title','line','Nensei Promotion Recap',D],
      ['phoneTitle','Title','line','Promotion Recap',M],
      ['full','Full detail button','line','VIEW FULL DETAIL',D,PROMO],
      ['boxSmall','Semester box: small line','line','ACADEMIC PUBLICATION SYNC',D,PROMO],
      ['boxTitle','Semester box: title','line','Choose Promotion Semester',D,PROMO],
      ['boxText','Semester box: description','text','Only semesters currently published through Administrator Academic Publication are available.',D,PROMO],
      ['boxPick','Semester box: label','line','AVAILABLE SEMESTER',D,PROMO],
      ['boxStatus','Semester box: status label','line','PUBLICATION STATUS',D,PROMO],
      ['sumAll','Total of students','line','Total Students',D,PROMO+' .summaryLabel'],
      ['sumUp','Total promoted','line','Promoted',D,PROMO+' .summaryLabel'],
      ['sumStay','Total retained','line','Retained',D,PROMO+' .summaryLabel'],
      ['sumNone','Total unspecified','line','Unspecified',D,PROMO+' .summaryLabel'],
      ['hint','Hint above the lists','line','Tap a Nensei to open its list',D,PROMO],
      ['openAll','Open all button','line','EXPAND ALL',D,PROMO],
      ['shutAll','Close all button','line','COLLAPSE ALL',D,PROMO],
      ['hName','Column: student','line','Gakusei',D,PROMO+HEADS],
      ['hId','Column: ID','line','Gakusei ID',D,PROMO+HEADS],
      ['hHouse','Column: house','line','House',D,PROMO+HEADS],
      ['hStatus','Column: status','line','Status',D,PROMO+HEADS],
      ['hRank','Column: ranking','line','Ranking',D,PROMO+HEADS],
      ['hNote','Column: remarks','line','Remarks',D,PROMO+HEADS],
      ['close','Close button','line','CLOSE',D,PROMO],
      ['phonePage','Title of the page','line','Registers',M,'[data-ap-screen="registers"] .apBar'],
      ['phoneUp','Word after the number promoted','line','promoted',M,'#apRegPromotion .apKinds'],
      ['phoneStay','Word after the number retained','line','retained',M,'#apRegPromotion .apKinds'],
      ['phoneNone','Word after the number unspecified','line','unspecified',M,'#apRegPromotion .apKinds'],
      ['phoneAll','All button','line','All',M,'#apRegPromotion'],
      ['phoneFull','Full detail link','line','View full detail',M,'#apRegPromotion']]},
    {key:'graduated',name:'Graduated Gakusei',about:'The alumni register',fields:[
      ['small','Small line above the title','line','卒業生名簿',D,'#graduatedModal'],
      ['title','Title','line','Graduated Gakusei'],
      ['text','Description','text','Alumni register by graduation cohort',D],
      ['openAll','Open all button','line','EXPAND ALL',D,'#graduatedModal'],
      ['shutAll','Close all button','line','COLLAPSE ALL',D,'#graduatedModal'],
      ['hint','Hint above the lists','line','Open a cohort to see its graduates',D,'#graduatedModal'],
      ['hWave','Column: cohort','line','Gelombang',D,'#graduatedModal'+HEADS],
      ['hName','Column: student','line','Gakusei',D,'#graduatedModal'+HEADS],
      ['hId','Column: ID','line','Gakusei ID',D,'#graduatedModal'+HEADS],
      ['hDate','Column: date','line','Graduation Date',D,'#graduatedModal'+HEADS],
      ['close','Close button','line','CLOSE',D,'#graduatedModal'],
      ['phoneCount','Number of alumni','line','{count} alumni in {number} cohorts',M,'#apRegGraduated'],
      ['phoneAll','Link to all alumni','line','Show all alumni',M,'#apRegGraduated'],
      ['phoneAllPage','Page of all alumni: title','line','All alumni',M,'#apPages .apBar']]},
    {key:'alumnus',store:'graduated',name:'Data of a Graduate',about:'What only graduates have on their page',fields:[
      ['certificate','Certificate heading','line','STUDY COMPLETION CERTIFICATE',D,DATA],
      ['certificateOpen','Certificate button','line','OPEN STUDY COMPLETION CERTIFICATE',D,DATA],
      ['datesSmall','Small line of the dates','line','ACADEMIC MILESTONES',D,DATA],
      ['datesTitle','Title of the dates','line','Enrollment & Graduation',D,DATA],
      ['dateIn','Enrollment date','line','ENROLLMENT DATE',D,DATA],
      ['dateOut','Graduation date','line','GRADUATION DATE',D,DATA],
      ['life','Life after graduation','line','LIFE AFTER GRADUATION',D,LIFE],
      ['phoneCard','Certificate tile and page','line','Certificate',M,'#asTiles,#apPages .apBar'],
      ['phoneCard2','Certificate tile, second line','line','Completion',M,'#asTiles'],
      ['phoneCardName','Certificate page: name','line','Study Completion Certificate',M,'#apPages .apSub'],
      ['phoneCardOpen','Certificate page: button','line','Open certificate',M,'#apPages'],
      ['phoneIn','Enrollment date','line','Enrollment date',M,FACT],
      ['phoneOut','Graduation date','line','Graduation date',M,FACT],
      ['phoneLife','Life after graduation','line','After Graduation',M,JOUR],
      ['stay','Resident of JMC: title','line','POST-GRADUATION RESIDENCY',D,LIFE],
      ['phoneStay','Resident of JMC: title','line','Post-Graduation Residency',M,JOUR],
      ['stayText','Resident of JMC: story','text','Upon graduation, destiny guided this Gakusei to JMC, where they were welcomed as a resident under ID {id}.','',LIFE],
      ['left','Former resident: title','line','RESIDENCY CONCLUDED',D,LIFE],
      ['phoneLeft','Former resident: title','line','Residency Concluded',M,JOUR],
      ['leftText','Former resident: story','text','After graduation, this Gakusei embraced life within JMC for a time, under Resident ID {id}, before ultimately choosing a new path, voluntarily withdrawing their residency and returning to the ordinary world.','',LIFE],
      ['beyond','Never a resident: title','line','BEYOND JMC',D,LIFE],
      ['phoneBeyond','Never a resident: title','line','Beyond JMC',M,JOUR],
      ['beyondText','Never a resident: story','text','Upon graduation, destiny may lead this Gakusei either back to the ordinary world or onward to life as an adult wizard under the auspices of JMC.','',LIFE],
      ['devoted','Devoted student: heading','line','DEVOTED STUDENT',D,ACAD],
      ['devotedFile','Devoted student: Kōron','line','Devoted Student Kōron',D,ACAD],
      ['devotedOpen','Devoted student: Kōron button','line','VIEW KŌRON',D,ACAD],
      ['devotedSmall','Devoted student: small line','line','Culminating Scholarly Work',D,ACAD],
      ['devotedTitle','Devoted student: title','line','Devoted Student Title','',ACAD+','+JOUR],
      ['devotedSubject','Devoted student: subject','line','Devoted Student Subject',D,ACAD],
      ['devotedText','Devoted student: description','text','A final testament of study, discipline, and magical devotion.',D,ACAD],
      ['devotedScore','Devoted student: score','line','Devoted Student Score',D,ACAD],
      ['devotedFinal','Devoted student: line under the score','line','Final Devotion Score',D,ACAD],
      ['phoneDevoted','Devoted student: heading','line','Devoted Student',M,JOUR],
      ['phoneSubject','Devoted student: subject','line','Subject',M,JOUR+' dt'],
      ['phoneScore','Devoted student: score','line','Score',M,JOUR+' dt'],
      ['phoneKoron','Devoted student: Kōron button','line','View Kōron',M,JOUR]]}
  ];
  const screenQuery=window.matchMedia('(max-width: 768px)'),SCREENS=['desktop','phone'];
  const screen=()=>screenQuery.matches?'phone':'desktop';
  const fieldsOf=(group,where)=>group.fields.filter(field=>!field[4]||field[4]===where);
  const groupOf=key=>GROUPS.find(group=>group.key===key);
  const storeOf=group=>group.store||group.key;
  const STORES=Array.from(new Set(GROUPS.map(storeOf)));
  /* every field of one stored row for one screen; the names are unique within a row */
  const storedFields=(store,where)=>GROUPS.filter(group=>storeOf(group)===store).flatMap(group=>fieldsOf(group,where));
  const originals={};
  GROUPS.forEach(group=>{const own=originals[storeOf(group)]=originals[storeOf(group)]||{};group.fields.forEach(field=>{own[field[0]]=field[3]})});
  let saved={},open=true,ready=false,listeners=[];
  const held=new Map();

  /* a stored group: {desktop:{…},phone:{…}}. Wording saved before the two were
     kept apart lies directly in the group and counts for both. */
  function read(rows){
    const next={};
    Object.keys(rows).forEach(key=>{
      if(!originals[key])return;
      try{
        const value=JSON.parse(rows[key])||{},group={};
        SCREENS.forEach(where=>{
          group[where]={};
          storedFields(key,where).forEach(([field,,kind])=>[value,value[where]].forEach(source=>{
            const item=source&&source[field];
            if(kind==='list'&&Array.isArray(item))group[where][field]=item.map(String).filter(line=>line.trim());
            /* a title, label or button is never left without words */
            else if(kind!=='list'&&typeof item==='string'&&(kind!=='line'||item.trim()))group[where][field]=item;
          }));
        });
        next[key]=group;
      }catch(error){}
    });
    return next;
  }
  /* wording that mentions the photo waits until the Apps Script can store one */
  const EARLIER={
    'login.text':'Login with the ID and password registered in the school system. SOA access is available only on your own student record.',
    'login.account':'Sign in to use SOA requests on your own record.'
  };
  const get=path=>{
    const [group,field]=path.split('.'),mine=saved[group]?saved[group][screen()][field]:undefined; /* group: the stored row */
    if(mine!==undefined)return mine;
    return !ready&&EARLIER[path]||originals[group][field];
  };
  /* ---------- swap ----------
     Fields with a place are found on the page by their original wording, also in
     what is drawn later, and get their new wording before anything is painted. */
  let swaps=new Map(),shapes=[],watcher=null;
  const swapped=new Map();
  function collect(){
    shapes=[];
    const where=screen(),map=new Map();
    GROUPS.forEach(group=>{
      const mine=saved[storeOf(group)]?saved[storeOf(group)][where]:null;
      if(mine)fieldsOf(group,where).forEach(([field,,,original,,place])=>{
        if(!place||mine[field]===undefined||mine[field]===original)return;
        if(/\{\w+\}/.test(original)){
          const names=[],shape=new RegExp('^'+original.split(/(\{\w+\})/).map(part=>/^\{\w+\}$/.test(part)?(names.push(part),'(.+?)'):part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('')+'$');
          shapes.push({shape,place,fill:word=>{const found=word.match(shape);return names.reduce((line,name,index)=>line.split(name).join(found[index+1]),mine[field])}});
          return;
        }
        if(!map.has(original))map.set(original,[]);
        map.get(original).push([place,mine[field]]);
      });
    });
    return map;
  }
  /* the new wording of a text inside an element, or null */
  function wordFor(word,element){
    const list=swaps.get(word),hit=list&&list.find(([place])=>element.closest(place));
    if(hit)return hit[1];
    const like=shapes.find(item=>item.shape.test(word)&&element.closest(item.place));
    return like?like.fill(word):null;
  }
  /* item: a text node or an input with words inside */
  function swapOne(item){
    const name=item.nodeType===3?'nodeValue':'placeholder',raw=item[name],before=swapped.get(item);
    if(!raw||before&&before.now===raw)return;
    const word=raw.trim(),element=item.nodeType===3?item.parentElement:item,next=word&&element?wordFor(word,element):null;
    if(next===null)return;
    const now=raw.replace(word,()=>next);
    swapped.set(item,{raw,now,name});
    item[name]=now;
  }
  function swapIn(root){
    if(root.nodeType===3){swapOne(root);return}
    if(root.nodeType!==1)return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),found=[];
    const known=word=>swaps.has(word)||shapes.some(item=>item.shape.test(word));
    while(walker.nextNode())if(known(walker.currentNode.nodeValue.trim()))found.push(walker.currentNode);
    if(root.matches('input'))found.push(root);
    found.concat(Array.from(root.querySelectorAll('input[placeholder]'))).forEach(swapOne);
  }
  function swapAll(){
    swapped.forEach((item,node)=>{if(node[item.name]===item.now)node[item.name]=item.raw});
    swapped.clear();
    swaps=collect();
    if(!swaps.size&&!shapes.length)return;
    if(!watcher){
      watcher=new MutationObserver(records=>{
        if(!swaps.size&&!shapes.length)return;
        records.forEach(record=>{if(record.type==='characterData')swapOne(record.target);else record.addedNodes.forEach(swapIn)});
        if(swapped.size>600)swapped.forEach((item,node)=>{if(!node.isConnected)swapped.delete(node)});
      });
      watcher.observe(document.body,{childList:true,subtree:true,characterData:true});
    }
    swapIn(document.body);
  }

  function apply(){
    document.querySelectorAll('[data-site-text]').forEach(element=>{
      const value=get(element.dataset.siteText);
      if(element.textContent!==value)element.textContent=value;
    });
    listeners.forEach(listener=>{try{listener()}catch(error){console.warn(error)}});
    swapAll();
  }
  /* only the fields of the edited group are replaced; the rest of the row stays */
  function merge(row,{where,names,changed}){
    const mine=Object.assign({},row&&row[where]);
    names.forEach(name=>{delete mine[name]});
    return Object.assign({},row,{[where]:Object.assign(mine,changed)});
  }
  /* a row as it is stored: versions without a change are left out */
  function pack(group){
    const store={};
    SCREENS.forEach(name=>{if(group&&group[name]&&Object.keys(group[name]).length)store[name]=group[name]});
    return Object.keys(store).length?JSON.stringify(store):'';
  }
  let rowsKept=null;
  function use(rows){
    const now=Date.now(),next=Object.assign({},rows);
    /* what was saved here a moment ago wins over a sheet that still answers with the old text */
    held.forEach((item,id)=>{
      if(now-item.at>HOLD_MS){held.delete(id);return}
      let value=item.value;
      /* only the version that was saved here; the other one may be newer in the sheet */
      if(item.where)value=pack(merge(read({[item.key]:next[item.key]||'{}'})[item.key],item));
      if(value)next[item.key]=value;else delete next[item.key];
    });
    saved=read(next);
    rowsKept=next;
    open=next.photoOpen!=='false';
    try{localStorage.setItem(STORE,JSON.stringify(next))}catch(error){}
    apply();
  }
  async function load(fresh){
    const result=await GakuseiDataService.getSiteText(Boolean(fresh));
    if(!result)return ready;
    ready=result.ready;
    use(result.rows);
    return ready;
  }
  function start(){
    try{const kept=JSON.parse(localStorage.getItem(STORE)||'null');if(kept&&typeof kept==='object'){saved=read(kept);open=kept.photoOpen!=='false'}}catch(error){}
    apply();
    /* turning a tablet or resizing the window moves to the wording of the other screen */
    screenQuery.addEventListener('change',apply);
    return load(false);
  }
  /* values: the group as typed for that screen. Only the differences are stored,
     next to the wording of the other screen, which is read again first. */
  async function save(key,values,where){
    const group=groupOf(key),store=storeOf(group),changed={},names=fieldsOf(group,where).map(field=>field[0]);
    fieldsOf(group,where).forEach(([field,,,original])=>{if(JSON.stringify(values[field])!==JSON.stringify(original))changed[field]=values[field]});
    const edit={key:store,where,names,changed};
    await load(true).catch(()=>false);
    await SiteBackend.admin('adminSaveSiteText',{key:store,value:pack(merge(saved[store],edit))});
    held.set(key+'|'+where,Object.assign({at:Date.now()},edit));
    use(rowsNow());
  }
  async function setOpen(next){
    await SiteBackend.admin('adminSetPhotoOpen',{open:next?'true':'false'});
    held.set('photoOpen',{at:Date.now(),key:'photoOpen',value:next?'':'false'});
    use(rowsNow());
  }
  function rowsNow(){if(rowsKept)return Object.assign({},rowsKept);try{return JSON.parse(localStorage.getItem(STORE)||'{}')||{}}catch(error){const rows={};Object.keys(saved).forEach(key=>{rows[key]=JSON.stringify(saved[key])});return rows}}
  /* what the editor works with: only the fields that exist on that screen */
  const first=(key,where)=>{const out={};fieldsOf(groupOf(key),where).forEach(field=>{out[field[0]]=field[3]});return JSON.parse(JSON.stringify(out))};
  /* the part of a stored row that belongs to one group */
  const mineOf=(key,where)=>{const group=groupOf(key),row=saved[storeOf(group)],out={};if(row)fieldsOf(group,where).forEach(([field])=>{if(row[where][field]!==undefined)out[field]=row[where][field]});return out};
  const values=(key,where)=>JSON.parse(JSON.stringify(Object.assign(first(key,where),mineOf(key,where))));
  const groups=where=>GROUPS.map(group=>Object.assign({},group,{fields:fieldsOf(group,where)})).filter(group=>group.fields.length);

  return{groups,screen,get,start,load,save,setOpen,values,originals:first,
    changed:(key,where)=>Object.keys(mineOf(key,where)).length>0,
    /* rows that are not wording, such as the list of officials */
    raw:key=>String(rowsNow()[key]||''),hold(key,value){held.set(key,{at:Date.now(),key,value});const rows=rowsNow();if(value)rows[key]=value;else delete rows[key];use(rows)},photoOpen:()=>open,ready:()=>ready,onChange:listener=>listeners.push(listener)};
})();

/* description + requirements as they appear above a form */
function siteWordsHtml(description,rules){
  return (description?'<p class="phText">'+escapeHtml(description)+'</p>':'')+
    (rules&&rules.length?'<ul class="phRules">'+rules.map(rule=>'<li>'+escapeHtml(rule)+'</li>').join('')+'</ul>':'');
}

const PhotoStudio=(()=>{
  const FULL=800,SMALL=240,MAX_CHARS=880000;
  let view=null;

  const houseOfId=id=>/KSI/.test(id)?'kosei':/TSY/.test(id)?'tsukiyomi':/YMY/.test(id)?'yamiyo':'';
  /* whose photo: the student who is logged in, or any student for the developer */
  const mine=()=>StudentPortalAuth.current();
  const me=()=>view?view.who:mine();
  const custom=()=>me()?GakuseiDataService.ownPhoto(me().id):null;
  const isDeveloper=()=>AcademicPublicationControl.isDeveloper();

  /* the camera buttons: on the record of the student who is logged in, and on every record for the developer */
  function sync(){
    const show=GakuseiDataService.ownPhotosReady()&&Boolean(currentStudentId)&&(isDeveloper()||StudentPortalAuth.matchesStudent(currentStudentId));
    ['asPhotoEdit','profilePhotoEdit'].forEach(id=>{const button=$(id);if(button)button.hidden=!show});
    const session=$('studentPhotoButton');
    if(session)session.hidden=!(GakuseiDataService.ownPhotosReady()&&StudentPortalAuth.isAuthenticated());
  }

  /* ---------- the panel: a bottom sheet on phones, a window on desktop ---------- */
  /* someone: {id, name} chosen by the developer; without it the record that is open, or the own one */
  function open(someone,own){
    if(alive()||!GakuseiDataService.ownPhotosReady())return;
    let who=someone&&someone.id?someone:null;
    if(!who&&!own&&isDeveloper()&&currentStudentId&&!StudentPortalAuth.matchesStudent(currentStudentId))who={id:currentStudentId,name:currentStudentName};
    if(who&&!isDeveloper())return;
    who=who?{id:String(who.id),name:String(who.name||who.id),staff:true}:mine();
    if(!who)return;
    const phone=PhoneApp.isPhone(),house=houseOfId(who.id),element=document.createElement('div');
    element.className=(phone?'apSheet cpSheet ':'')+'phStudio'+(house?' dorm-'+house:'');
    if(!phone)element.id='photoStudio';
    element.tabIndex=-1;
    element.setAttribute('role','dialog');
    element.setAttribute('aria-modal','true');
    element.setAttribute('aria-label',SiteText.get('photo.title'));
    element.innerHTML='<div class="'+(phone?'apSheetBox ':'')+'phBox"></div>';
    view={who,element,phone,box:element.firstChild,back:document.activeElement,picture:null,busy:false};
    element.addEventListener('click',event=>{
      const button=event.target.closest('[data-ph]');
      if(button)press(button.dataset.ph);
      else if(!event.target.closest('.phBox')&&!view.picture&&!view.busy)close();
    });
    if(phone)PhoneApp.layer(element);
    else{document.body.appendChild(element);document.body.classList.add('ph-open');element.focus({preventScroll:true})}
    drawStart();
  }
  function close(){
    if(!view)return;
    const {element,phone,back}=view;
    view=null;
    if(phone){if(element.isConnected&&!element.hidden)PhoneApp.closePage();return}
    element.remove();
    document.body.classList.remove('ph-open');
    if(back&&back.isConnected)back.focus({preventScroll:true});
  }
  /* the phone's own Back button removes the sheet without asking us */
  const alive=()=>{if(view&&!view.element.isConnected)view=null;return Boolean(view)};
  const button=(action,label,look,off)=>'<button type="button" class="'+(look||'phNo')+'" data-ph="'+action+'"'+(off?' disabled':'')+'>'+label+'</button>';

  const top=title=>'<div class="phTop"><h2>'+title+'</h2><button type="button" class="phX" data-ph="close" aria-label="Close"></button></div>';

  function drawStart(message){
    if(!alive())return;
    view.picture=null;
    const staff=me().staff,isOpen=staff||SiteText.photoOpen(),own=custom();
    view.box.innerHTML=(staff?top('Photo of '+escapeHtml(me().name))+'<p class="phText">You are changing this as the developer. The photo in the school system itself stays as it is.</p>':top(escapeHtml(SiteText.get('photo.title')))+
      siteWordsHtml(SiteText.get('photo.text'),SiteText.get('photo.rules')))+
      (isOpen?'':'<p class="phNote">Photo changes are closed at the moment.</p>')+
      (message?'<p class="phNote is-bad" role="alert">'+escapeHtml(message)+'</p>':'')+
      '<input type="file" class="phFile" accept="image/jpeg,image/png,image/webp" aria-label="Choose a photo" tabindex="-1">'+
      button('choose','Choose New Photo','phGo',!isOpen)+button('adjust','Adjust Original Photo','phGo is-second',!isOpen)+
      (own?button('original','Use Original Photo'):'')+button('close',own?'Close':'Not Now');
    view.box.querySelector('.phFile').addEventListener('change',event=>{const file=event.target.files&&event.target.files[0];if(file)load(file)});
    view.box.scrollTop=0;
  }

  function drawOriginal(message){
    view.box.innerHTML=top('Use Original Photo')+'<p class="phText">'+(me().staff?'The photo of '+escapeHtml(me().name)+' that was set here':'Your own photo')+' will be removed and the original from the school system will be shown again.</p>'+
      (message?'<p class="phNote is-bad" role="alert">'+escapeHtml(message)+'</p>':'')+
      button('remove','Yes, Use Original','phGo')+button('start',me().staff?'Keep This Photo':'Keep My Photo');
  }

  async function press(action){
    if(!alive()||view.busy)return;
    if(action==='choose')view.box.querySelector('.phFile').click();
    else if(action==='adjust')loadOriginal();
    else if(action==='close')close();
    else if(action==='start')drawStart();
    else if(action==='original')drawOriginal();
    else if(action==='remove')remove();
    else if(action==='send')send();
  }

  /* ---------- choosing and framing ---------- */
  async function load(file){
    const url=URL.createObjectURL(file),image=new Image();
    image.decoding='async';
    try{
      await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url});
      if(!image.naturalWidth)throw new Error('empty');
    }catch(error){
      URL.revokeObjectURL(url);
      drawStart('This file could not be opened. Choose a JPG or PNG photo.');
      return;
    }
    if(!alive()){URL.revokeObjectURL(url);return}
    take(image,'');
    URL.revokeObjectURL(url);
  }
  /* The original comes from Drive. It is only read, so it can be moved and
     zoomed here; what is saved lies on top of it like any chosen photo. */
  async function loadOriginal(){
    const current=view,id=me().id;
    view.busy=true;view.box.classList.add('is-busy');
    view.box.querySelectorAll('button').forEach(item=>{item.disabled=item.dataset.ph!=='close'});
    const go=view.box.querySelector('[data-ph=adjust]');
    if(go)go.textContent='Opening…';
    let image=null;
    try{
      if(!GakuseiDataService.originalPhoto(id).length)await GakuseiDataService.getStudentData(id).catch(()=>null);
      const urls=GakuseiDataService.originalPhoto(id);
      for(const url of urls.map(corsSafeImageUrl).concat(urls)){
        image=await readable(url);
        if(image||!alive()||view!==current)break;
      }
    }catch(error){console.warn('[Mahoutokoro original photo]',error)}
    if(!alive()||view!==current)return;
    view.busy=false;view.box.classList.remove('is-busy');
    if(!image){drawStart('The original photo could not be opened. Check your connection, or choose a new photo.');return}
    take(image,'original');
  }
  /* a picture whose pixels may be used, or null */
  function readable(url){
    return new Promise(resolve=>{
      const image=new Image(),stop=result=>{clearTimeout(timer);image.onload=image.onerror=null;resolve(result)},timer=setTimeout(()=>stop(null),20000);
      image.crossOrigin='anonymous';
      image.referrerPolicy='no-referrer';
      image.decoding='async';
      image.onload=()=>{
        try{
          if(image.naturalWidth<40)return stop(null);
          const test=document.createElement('canvas');test.width=test.height=2;
          const pen=test.getContext('2d');pen.drawImage(image,0,0,2,2);pen.getImageData(0,0,1,1);
          stop(image);
        }catch(error){stop(null)}
      };
      image.onerror=()=>stop(null);
      image.src=url;
    });
  }
  function take(image,from){
    /* very large photos are made smaller once, so moving them stays smooth */
    const w=image.naturalWidth,h=image.naturalHeight,ratio=Math.min(1,2000/Math.min(w,h),3200/Math.max(w,h)),source=document.createElement('canvas');
    source.width=Math.max(1,Math.round(w*ratio));source.height=Math.max(1,Math.round(h*ratio));
    const context=source.getContext('2d');
    context.fillStyle='#fff';context.fillRect(0,0,source.width,source.height);
    context.imageSmoothingQuality='high';
    context.drawImage(image,0,0,source.width,source.height);
    view.picture={from,source,w:source.width,h:source.height,zoom:1,x:.5,y:h>w?.36:.5,small:Math.min(w,h)<360};
    drawFrame();
  }

  function drawFrame(message){
    const p=view.picture;
    view.box.innerHTML=top(p.from?'Adjust Original Photo':'Adjust Photo')+
      '<div class="phStage" tabindex="0" role="group" aria-label="Photo. Drag to move, pinch or scroll to zoom. Arrow keys also move it."><canvas width="'+FULL+'" height="'+FULL+'"></canvas><i aria-hidden="true"></i></div>'+
      '<label class="phZoom"><span aria-hidden="true"></span><input type="range" min="1" max="4" step="0.01" value="'+p.zoom+'" aria-label="Zoom"><span class="is-big" aria-hidden="true"></span></label>'+
      '<div class="phLooks" aria-hidden="true"><canvas width="184" height="184"></canvas><canvas width="96" height="96"></canvas><canvas width="64" height="64"></canvas><p>How it looks on '+(me().staff?'the':'your')+' record, documents and lists</p></div>'+
      (p.small?'<p class="phNote">This photo is quite small and may look blurry.</p>':'')+
      (message?'<p class="phNote is-bad" role="alert">'+escapeHtml(message)+'</p>':'')+
      button('send','Save Photo','phGo')+button('choose',p.from?'Choose New Photo':'Choose Another')+
      '<input type="file" class="phFile" accept="image/jpeg,image/png,image/webp" aria-label="Choose a photo" tabindex="-1">';
    view.box.querySelector('.phFile').addEventListener('change',event=>{const file=event.target.files&&event.target.files[0];if(file)load(file)});
    const stage=view.box.querySelector('.phStage'),range=view.box.querySelector('.phZoom input');
    range.addEventListener('input',()=>{p.zoom=Number(range.value);paint()});
    move(stage,range);
    view.box.scrollTop=0;
    paint();
  }

  /* the square cut from the photo: centre x,y (0–1) and zoom 1–4 */
  function cut(){
    const p=view.picture,side=Math.min(p.w,p.h)/p.zoom;
    const half=side/2,x=Math.min(p.w-half,Math.max(half,p.x*p.w)),y=Math.min(p.h-half,Math.max(half,p.y*p.h));
    p.x=x/p.w;p.y=y/p.h;
    return{x:x-half,y:y-half,side};
  }
  let frame=0;
  function paint(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      if(!alive()||!view.picture)return;
      const area=cut();
      view.box.querySelectorAll('canvas').forEach(canvas=>{
        const context=canvas.getContext('2d');
        context.imageSmoothingQuality='high';
        context.drawImage(view.picture.source,area.x,area.y,area.side,area.side,0,0,canvas.width,canvas.height);
      });
    });
  }
  function move(stage,range){
    const p=view.picture,points=new Map();
    let gap=0;
    const zoomTo=value=>{p.zoom=Math.min(4,Math.max(1,value));range.value=p.zoom;paint()};
    const shift=(dx,dy)=>{const side=Math.min(p.w,p.h)/p.zoom,width=stage.clientWidth||1;p.x-=dx/width*side/p.w;p.y-=dy/width*side/p.h;cut();paint()};
    const spread=()=>{const [a,b]=Array.from(points.values());return Math.hypot(a.x-b.x,a.y-b.y)||1};
    stage.addEventListener('pointerdown',event=>{
      points.set(event.pointerId,{x:event.clientX,y:event.clientY});
      try{stage.setPointerCapture(event.pointerId)}catch(error){}
      if(points.size===2)gap=spread();
      event.preventDefault();
      stage.focus({preventScroll:true});
    });
    stage.addEventListener('pointermove',event=>{
      const last=points.get(event.pointerId);
      if(!last||view&&view.busy)return;
      const share=points.size;
      shift((event.clientX-last.x)/share,(event.clientY-last.y)/share);
      points.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(share===2){const now=spread();zoomTo(p.zoom*now/gap);gap=now}
    });
    ['pointerup','pointercancel','lostpointercapture'].forEach(name=>stage.addEventListener(name,event=>{points.delete(event.pointerId);if(points.size===2)gap=spread()}));
    stage.addEventListener('wheel',event=>{event.preventDefault();if(!view.busy)zoomTo(p.zoom*Math.exp(-event.deltaY*.0016))},{passive:false});
    stage.addEventListener('keydown',event=>{
      const step={ArrowLeft:[14,0],ArrowRight:[-14,0],ArrowUp:[0,14],ArrowDown:[0,-14]}[event.key];
      if(step)shift(step[0],step[1]);
      else if(event.key==='+'||event.key==='=')zoomTo(p.zoom+.12);
      else if(event.key==='-')zoomTo(p.zoom-.12);
      else return;
      event.preventDefault();
    });
  }

  function jpeg(size,limit){
    const canvas=document.createElement('canvas'),area=cut();
    canvas.width=canvas.height=size;
    const context=canvas.getContext('2d');
    context.imageSmoothingQuality='high';
    context.drawImage(view.picture.source,area.x,area.y,area.side,area.side,0,0,size,size);
    let quality=.9,data=canvas.toDataURL('image/jpeg',quality);
    while(data.length>limit&&quality>.4){quality-=.1;data=canvas.toDataURL('image/jpeg',quality)}
    return data;
  }

  function wait(words){
    view.busy=true;
    view.box.classList.add('is-busy');
    view.box.querySelectorAll('button,input').forEach(item=>{item.disabled=true});
    const go=view.box.querySelector('.phGo');
    if(go)go.textContent=words;
  }
  async function send(){
    const image=jpeg(FULL,MAX_CHARS),thumb=jpeg(SMALL,140000),who=me(),id=who.id,mine=view;
    wait('Saving…');
    try{
      const result=who.staff?await SiteBackend.admin('developerSetPhoto',{studentId:id,name:who.name,image,thumb},60000):await SiteBackend.student('setMyPhoto',{image,thumb},60000);
      GakuseiDataService.noteOwnPhoto(result.id||id,result);
      finish(mine,who.staff?'The new photo of '+who.name+' is saved.':'Your new photo is on your record.');
    }catch(error){
      if(!alive()||view!==mine){setStatus('The photo was not saved. '+error.message);return}
      view.busy=false;view.box.classList.remove('is-busy');
      drawFrame(who.staff?serverIsOld(error):error.message);
      view.box.querySelector('.is-bad').scrollIntoView({block:'nearest'});
    }
  }
  async function remove(){
    const who=me(),id=who.id,mine=view;
    wait('Removing…');
    try{
      if(who.staff)await SiteBackend.admin('adminResetPhoto',{studentId:id},45000);
      else await SiteBackend.student('removeMyPhoto',{},45000);
      GakuseiDataService.noteOwnPhoto(id,null);
      finish(mine,who.staff?who.name+' uses the original photo again.':'Your original photo is shown again.');
    }catch(error){
      if(!alive()||view!==mine){setStatus('The photo was not removed. '+error.message);return}
      view.busy=false;view.box.classList.remove('is-busy');
      drawOriginal(error.message);
    }
  }
  function finish(mine,words){
    if(alive()&&view===mine)close();
    refresh();
    setStatus(words);
  }
  /* every place that shows the photo reads it again */
  function refresh(){
    GakuseiRoster.expire();
    if(currentStudentId)fetchStudent(currentStudentId,true);
    if(document.body.classList.contains('front-mode'))loadCurrentGpRanking(true);
    PhoneApp.renderAccount();
    AdminMore.draw();
  }

  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&alive()&&!view.phone&&!view.busy){event.stopPropagation();close()}},true);
  return{open,openMine:()=>open(null,true),sync,refresh};
})();

/* =========================================================
   V189 — ADMIN: photos and site text (the second and third page)
   ========================================================= */
const AdminMore=(()=>{
  let page='desk',query='',ask='',group='home',openGroup='',where='desktop',seek='',loading=false;
  const drafts={},notes={},busy=new Set();
  const say=(key,text,bad)=>{notes[key]=text?{text,bad:Boolean(bad)}:null};
  const noteHtml=key=>notes[key]?'<p class="adNote'+(notes[key].bad?' is-bad':'')+'" role="status">'+escapeHtml(notes[key].text)+'</p>':'';
  const reason=error=>String(error&&error.message||error||'').trim();
  const button=(action,label,look,extra)=>'<button type="button" class="adBtn is-'+look+'" data-am="'+action+'"'+(extra||'')+'>'+label+'</button>';
  const askHtml=(text,yes,look)=>'<div class="adAsk" role="group"><p>'+text+'</p><div>'+button('no','Not Now','quiet')+button('yes',yes,look||'gold')+'</div></div>';
  const key=id=>String(id||'').replace(/\s+/g,'').toUpperCase();
  const person=id=>(GakuseiRoster.rows()||[]).find(row=>key(row.nomorId)===key(id))||null;
  const setupHtml='<section class="adCard adSetup"><h3>Not connected yet</h3><p class="adText">Add Foto_dan_Teks.gs to your Apps Script and run siapkanFotoDanTeks once. Then press Refresh here.</p></section>';

  /* ---------- photos ---------- */
  function accessHtml(){
    const on=SiteText.photoOpen(),word=busy.has('open')?'<button type="button" class="adBtn is-line" disabled>'+(on?'Closing…':'Opening…')+'</button>':'';
    return '<div class="phAccess"><div><h3>Photo Changes</h3><p class="adState'+(on?' is-on':'')+'">'+(on?'Open':'Closed')+'</p><p class="adText">'+(on?'Students who are logged in can change their own photo.':'Students cannot change their photo. Photos already in use stay.')+'</p></div>'+
      (word||(ask==='open'?(on?askHtml('Close photo changes for every student?','Yes, Close','red'):askHtml('Let students change their own photo?','Yes, Open')):button('open',on?'Close Photo Changes':'Open Photo Changes',on?'line':'gold')))+'</div>'+noteHtml('open');
  }
  function face(urls,name,house,className){
    return '<span class="adFace '+(className||'')+(house?' dorm-'+house:'')+'" aria-hidden="true"><b>'+escapeHtml(String(name||'?').trim().charAt(0)||'?')+'</b>'+(urls&&urls.length?gradImage(PhoneApp.sized(urls,200),''):'')+'</span>';
  }
  function photosHtml(){
    const words=query.normalize('NFKC').toLowerCase().trim();
    const all=GakuseiDataService.ownPhotoList().map(item=>Object.assign({row:person(item.id)},item));
    const rows=all.filter(item=>!words||[item.id,item.name,item.row&&item.row.namaLatin].some(value=>String(value||'').normalize('NFKC').toLowerCase().includes(words)));
    if(!all.length)return noteHtml('photos')+'<p class="adEmpty">Every student uses the original photo.</p>';
    if(!rows.length)return noteHtml('photos')+'<p class="adEmpty">Nothing matches “'+escapeHtml(query)+'”.</p>';
    return noteHtml('photos')+'<ol class="adRows">'+rows.map(item=>{
      const name=item.row&&item.row.namaLatin||item.name||item.id,house=item.row?PhoneApp.houseOf(item.row):'',when=formatAdminTimestamp(item.updatedAt);
      const original=(item.row&&item.row.photoUrls||[]).filter(url=>!item.urls.includes(url)),asking=ask==='reset|'+item.id;
      return '<li class="adRow adPhoto'+(asking?' is-ask':'')+'">'+face(item.urls,name,house,'is-big')+
        '<div class="adWho"><button type="button" data-open-student="'+escapeHtml(item.id)+'" title="Open student record">'+escapeHtml(name)+'</button><em>'+escapeHtml(item.id)+'</em>'+(when?'<em>Changed '+escapeHtml(when)+'</em>':'')+'</div>'+
        '<div class="adOrigin">'+face(original,name,house)+'<em>Original</em></div>'+
        '<div class="adDo">'+(busy.has('reset|'+item.id)?'<span>Resetting…</span>':asking?'':(AcademicPublicationControl.isDeveloper()?button('photo','Change','thin is-plain',' data-key="'+escapeHtml(item.id)+'" data-name="'+escapeHtml(name)+'" aria-label="Change the photo of '+escapeHtml(name)+'"'):'')+button('reset','Reset','thin',' data-key="'+escapeHtml(item.id)+'" aria-label="Reset the photo of '+escapeHtml(name)+'"'))+'</div>'+
        (asking?askHtml('Go back to the original photo of '+escapeHtml(name)+'?','Yes, Reset','red'):'')+'</li>';
    }).join('')+'</ol>';
  }

  /* ---------- site text ---------- */
  /* where: the version being edited, 'desktop' or 'phone'; each keeps its own drafts and messages */
  const VERSIONS=[['desktop','Desktop'],['phone','Phone']];
  const slot=(name,side)=>(side||where)+'|'+name;
  const groupOf=(name,side)=>SiteText.groups(side||where).find(item=>item.key===name);
  const draft=name=>drafts[slot(name)]||(drafts[slot(name)]=SiteText.values(name,where));
  const clean=(name,values,side)=>{const out={};groupOf(name,side).fields.forEach(([field,,kind,original])=>{out[field]=kind==='list'?(values[field]||[]).map(line=>line.trim()).filter(Boolean):String(values[field]||'').trim()||(kind==='line'?original:'')});return out};
  const dirty=(name,side=where)=>Boolean(drafts[slot(name,side)])&&JSON.stringify(clean(name,drafts[slot(name,side)],side))!==JSON.stringify(clean(name,SiteText.values(name,side),side));
  const waiting=side=>SiteText.groups(side).some(item=>dirty(item.key,side));
  /* finding a text by the words on the page or by its label */
  const plain=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const fits=(item,field)=>!plain(seek)||[item.name,field[1],field[3],draft(item.key)[field[0]]].some(value=>plain([].concat(value).join(' ')).includes(plain(seek)));
  const shownGroups=()=>SiteText.groups(where).filter(item=>item.fields.some(field=>fits(item,field)));
  /* "See {semester} Point Log": the part between braces comes from the site */
  const fillNote=original=>{const parts=String(original||'').match(/\{\w+\}/g);return parts?'<small>'+parts.join(' and ')+(parts.length>1?' are':' is')+' filled in by the site.</small>':''};
  function formHtml(name){
    const values=draft(name),item=groupOf(name),saved=SiteText.values(name,where),wide=!item.preview&&item.fields.length>4;
    return '<div class="phForm'+(wide?' is-wide':'')+'" data-group="'+name+'">'+item.fields.filter(field=>fits(item,field)).map(([field,label,kind,original])=>{
      const id='st-'+name+'-'+field;
      if(kind==='list')return '<fieldset><legend>'+label+'</legend><ul>'+(values[field]||[]).map((line,index)=>'<li><textarea rows="1" maxlength="160" data-field="'+field+'" data-index="'+index+'" aria-label="'+label+' '+(index+1)+'">'+escapeHtml(line)+'</textarea>'+
          '<button type="button" class="phUp" data-am="up" data-field="'+field+'" data-index="'+index+'" aria-label="Move up"'+(index?'':' disabled')+'></button><button type="button" class="phDrop" data-am="drop" data-field="'+field+'" data-index="'+index+'" aria-label="Remove"></button></li>').join('')+'</ul>'+
          ((values[field]||[]).length<10?'<button type="button" class="phAdd" data-am="add" data-field="'+field+'">Add Requirement</button>':'')+'</fieldset>';
      return '<div class="phField'+(kind==='line'?'':' is-long')+'"><label for="'+id+'">'+label+'</label>'+(kind==='line'?'<input id="'+id+'" type="text" maxlength="70" data-field="'+field+'" placeholder="'+escapeHtml(original)+'" value="'+escapeHtml(values[field])+'">':'<textarea id="'+id+'" rows="2" maxlength="600" data-field="'+field+'">'+escapeHtml(values[field])+'</textarea>')+
        (original&&saved[field]!==original?'<small>Original: '+escapeHtml(original)+'</small>':'')+fillNote(original)+'</div>';
    }).join('')+
    '<div class="phSave">'+saveHtml(name)+'</div></div>';
  }
  function saveHtml(name){
    if(busy.has('text|'+slot(name)))return '<div class="phBtns"><span></span><button type="button" class="adBtn is-gold" disabled>Saving…</button></div>';
    if(ask==='restore|'+name)return askHtml('Bring back the original '+where+' wording of '+escapeHtml(groupOf(name).name)+'?','Yes, Restore','red');
    return noteHtml('text|'+slot(name))+'<div class="phBtns">'+button('restore','Restore Original','quiet',(SiteText.changed(name,where)||dirty(name)?'':' disabled'))+button('save','Save','gold',dirty(name)?'':' disabled')+'</div>';
  }
  function previewHtml(name){
    const values=clean(name,draft(name));
    return groupOf(name).fields.filter(field=>!field[5]).map(([field,label,kind])=>kind==='line'?'<h4>'+escapeHtml(values[field])+'</h4>':kind==='text'?(values[field]?'<p>'+escapeHtml(values[field])+'</p>':''):values[field].length?'<ul class="phRules">'+values[field].map(line=>'<li>'+escapeHtml(line)+'</li>').join('')+'</ul>':'').join('')||'<p>Nothing is shown here.</p>';
  }
  const mark=name=>dirty(name)?' <i>Not saved</i>':SiteText.changed(name,where)?' <i class="is-set">Changed</i>':'';
  const whereHtml=()=>'<div class="phWhere"><p id="phWhereAsk">Which version do you want to edit?</p><div role="group" aria-labelledby="phWhereAsk">'+
    VERSIONS.map(([key,name])=>'<button type="button" data-am="where" data-key="'+key+'" aria-pressed="'+(where===key)+'">'+name+(waiting(key)?' <i>Not saved</i>':'')+'</button>').join('')+'</div><input type="search" class="adFind phSeek" data-am="seek" placeholder="Find a text" aria-label="Find a text" autocomplete="off" value="'+escapeHtml(seek)+'"></div>';
  function textHtml(){
    const list=shownGroups(),looking=Boolean(plain(seek)),none='<p class="adEmpty">No text matches “'+escapeHtml(seek)+'”.</p>';
    if(PhoneApp.isPhone())return whereHtml()+(list.length?'':none)+list.map(item=>{const open=looking||openGroup===item.key;return '<section class="adCard phFold'+(open?' is-open':'')+'"><button type="button" class="phHead" data-am="fold" data-key="'+item.key+'" aria-expanded="'+open+'"><strong>'+escapeHtml(item.name)+mark(item.key)+'</strong><em>'+escapeHtml(item.about)+'</em></button>'+(open?formHtml(item.key):'')+'</section>'}).join('');
    if(!list.length)return whereHtml()+none;
    if(!list.some(item=>item.key===group))group=list[0].key;
    const preview=groupOf(group).preview;
    return whereHtml()+'<div class="phDesk'+(preview?'':' no-see')+'"><nav class="adCard" aria-label="Texts">'+list.map(item=>'<button type="button" class="'+(group===item.key?'is-on':'')+'" data-am="group" data-key="'+item.key+'" aria-current="'+(group===item.key)+'"><strong>'+escapeHtml(item.name)+mark(item.key)+'</strong><em>'+escapeHtml(item.about)+'</em></button>').join('')+'</nav>'+
      '<section class="adCard phEditor">'+formHtml(group)+'</section>'+(preview?'<aside class="adCard phSee"><h3>Preview</h3><div class="phMini">'+previewHtml(group)+'</div></aside>':'')+'</div>';
  }

  /* ---------- drawing ---------- */
  function put(id,html){
    const element=$(id);
    if(!element||element.adHtml===html)return;
    const field=element.contains(document.activeElement)?document.activeElement:null,active=field&&field.dataset,caret=field&&/^(TEXTAREA|INPUT)$/.test(field.tagName)?[field.selectionStart,field.selectionEnd]:null;
    const was=active&&[active.am||'',active.key||'',active.field||'',active.index||''].join('|');
    const scroll=Array.from(element.querySelectorAll('.phEditor,.phDesk nav')).map(item=>item.scrollTop);
    element.adHtml=html;
    element.innerHTML=html;
    element.querySelectorAll('.phEditor,.phDesk nav').forEach((item,index)=>{item.scrollTop=scroll[index]||0});
    bindGradImages(element);
    element.querySelectorAll('textarea').forEach(grow);
    if(was===null)return;
    const next=element.querySelector('.adAsk button')||Array.from(element.querySelectorAll('[data-am],[data-field]')).find(item=>[item.dataset.am||'',item.dataset.key||'',item.dataset.field||'',item.dataset.index||''].join('|')===was);
    if(!next)return;
    next.focus({preventScroll:true});
    if(caret&&caret[0]!==null&&next.setSelectionRange)next.setSelectionRange(caret[0],caret[1]);
  }
  const grow=area=>{area.style.setProperty('height','auto','important');area.style.setProperty('height',area.scrollHeight+2+'px','important')};
  function draw(){
    const count=GakuseiDataService.ownPhotoList().length,menu=$('adMenu');
    if(!menu)return;
    const developer=AcademicPublicationControl.isDeveloper();
    /* site text and passwords belong to the developer; the server refuses them to anyone else */
    if(!developer&&['text','officials','keys'].includes(page))page='desk';
    menu.classList.toggle('is-dev',developer);
    put('adMenu',[['desk','Records &amp; SOA'],['photos','Photos'+(count?' <b>'+count+'</b>':'')],['logins','Logins']].concat(developer?[['text','Site Text'],['officials','Officials'],['keys','Passwords']]:[]).map(([name,label])=>'<button type="button" data-am="page" data-key="'+name+'" aria-pressed="'+(page===name)+'">'+label+'</button>').join(''));
    $('adPageDesk').hidden=page!=='desk';
    $('adPagePhotos').hidden=page!=='photos';
    $('adPageText').hidden=page!=='text';
    $('adPageKeys').hidden=page!=='keys';
    $('adPageLogins').hidden=page!=='logins';
    $('adPageOfficials').hidden=page!=='officials';
    if(page==='keys')DeveloperDesk.draw();
    if(page==='logins')LoginsDesk.show();
    if(page==='officials')OfficialsDesk.draw();
    if(page==='photos'){
      const ready=GakuseiDataService.ownPhotosReady();
      put('adPhotoAccess',ready?accessHtml():loading?'<div class="adWait"><i></i></div>':setupHtml);
      $('adPhotoCard').hidden=!ready;
      if(ready){
        put('adPhotoHead','<div class="adHead"><h3>Photos Chosen by Students</h3>'+(count>5?'<input type="search" class="adFind" placeholder="Find a name or ID" aria-label="Find a name or ID" autocomplete="off">':'')+'</div>');
        const find=$('adPhotoHead').querySelector('.adFind');if(find&&find.value!==query)find.value=query;
        put('adPhotoList',photosHtml());
      }
    }
    if(page==='text')put('adPageText',SiteText.ready()?textHtml():loading?'<div class="adWait"><i></i><i></i><i></i></div>':setupHtml);
  }
  /* while typing only the buttons, the marks and the preview follow; the field stays as it is */
  function follow(name){
    const root=$('adPageText'),save=root.querySelector('.phForm[data-group="'+name+'"] .phSave'),mini=root.querySelector('.phMini');
    if(save){const html=saveHtml(name);if(save.adHtml!==html){save.adHtml=html;save.innerHTML=html}}
    if(mini)mini.innerHTML=previewHtml(name);
    const nav=root.querySelector('[data-key="'+name+'"] strong');
    if(nav)nav.innerHTML=escapeHtml(groupOf(name).name)+mark(name);
    const side=root.querySelector('.phWhere [data-key="'+where+'"]');
    if(side)side.innerHTML=VERSIONS.find(item=>item[0]===where)[1]+(waiting(where)?' <i>Not saved</i>':'');
    root.adHtml=null;
  }

  async function refresh(){
    LoginsDesk.refresh();
    loading=true;draw();
    await Promise.all([SiteText.load(true).catch(()=>false),GakuseiDataService.loadOwnPhotos(true).catch(()=>false)]);
    loading=false;draw();
    PhotoStudio.sync();
  }

  /* ---------- actions ---------- */
  async function setOpen(){
    const next=!SiteText.photoOpen();
    busy.add('open');say('open','');draw();
    try{await SiteText.setOpen(next);say('open',next?'Students can change their photo now.':'Photo changes are now closed.')}
    catch(error){say('open','Nothing was changed. '+reason(error),true)}
    busy.delete('open');draw();
  }
  async function reset(id){
    const item=GakuseiDataService.ownPhotoList().find(entry=>entry.id===id),name=(person(id)||{}).namaLatin||item&&item.name||id;
    busy.add('reset|'+id);say('photos','');draw();
    try{
      await SiteBackend.admin('adminResetPhoto',{studentId:id});
      GakuseiDataService.noteOwnPhoto(id,null);
      say('photos',name+' uses the original photo again.');
      PhotoStudio.refresh();
    }catch(error){say('photos','The photo was not reset. '+reason(error),true)}
    busy.delete('reset|'+id);draw();
  }
  async function saveText(name,values,words){
    const side=where,kept=slot(name),note='text|'+kept;
    busy.add(note);say(note,'');draw();
    try{await SiteText.save(name,values,side);delete drafts[kept];say(note,words)}
    catch(error){say(note,'Not saved. '+reason(error),true)}
    busy.delete(note);draw();
  }

  function press(event){
    const element=event.target.closest('[data-am]');
    if(!element||element.disabled||element.dataset.am==='seek'||!AcademicPublicationControl.isAdmin())return;
    const action=element.dataset.am,name=element.dataset.key||'',was=ask,form=element.closest('.phForm'),inside=form?form.dataset.group:'';
    ask='';
    if(action==='page'){page=name;const card=document.querySelector('.adminModalCard');if(PhoneApp.isPhone())card.scrollTop=0}
    else if(action==='open')ask='open';
    else if(action==='reset')ask='reset|'+name;
    else if(action==='photo'){PhotoStudio.open({id:name,name:element.dataset.name});return}
    else if(action==='where')where=name;
    else if(action==='group'){group=name;const editor=$('adPageText').querySelector('.phEditor');if(editor)editor.scrollTop=0}
    else if(action==='fold')openGroup=openGroup===name?'':name;
    else if(['add','drop','up'].includes(action)){
      const list=draft(inside)[element.dataset.field],index=Number(element.dataset.index);
      if(action==='add')list.push('');
      else if(action==='drop')list.splice(index,1);
      else if(index>0)list.splice(index-1,0,list.splice(index,1)[0]);
      say('text|'+slot(inside),'');
      draw();
      if(action==='add'){const areas=$('adPageText').querySelectorAll('.phForm[data-group="'+inside+'"] li textarea');if(areas.length)areas[areas.length-1].focus()}
      return;
    }
    else if(action==='restore')ask='restore|'+inside;
    else if(action==='save'){saveText(inside,clean(inside,draft(inside)),'Saved. The '+where+' version shows the new wording now.');return}
    else if(action==='yes'){
      if(was==='open')setOpen();
      else if(was.startsWith('reset|'))reset(was.slice(6));
      else if(was.startsWith('restore|')){const target=was.slice(8);saveText(target,SiteText.originals(target,where),'The original '+where+' wording is back.')}
    }
    draw();
  }
  function type(event){
    const element=event.target,form=element.closest('.phForm');
    if(element.classList.contains('adFind')&&element.closest('#adPhotoHead')){query=element.value;ask='';put('adPhotoList',photosHtml());return}
    if(element.dataset.am==='seek'){seek=element.value;ask='';draw();return}
    if(!form||!element.dataset.field)return;
    const values=draft(form.dataset.group),value=element.value.replace(/\s*\n\s*/g,' ');
    if(element.dataset.index!==undefined)values[element.dataset.field][Number(element.dataset.index)]=value;
    else values[element.dataset.field]=element.value;
    if(element.tagName==='TEXTAREA')grow(element);
    say('text|'+slot(form.dataset.group),'');
    follow(form.dataset.group);
  }
  function open(view){
    if(!view.amBound){
      view.amBound=true;view.addEventListener('click',press);view.addEventListener('input',type);
      /* the window became a phone screen or the other way round: only the layout follows */
      window.matchMedia('(max-width: 768px)').addEventListener('change',()=>{if(AcademicPublicationControl.isAdmin())draw()});
    }
    page='desk';query='';seek='';ask='';openGroup='';group='home';
    /* starts with the version of the screen in use */
    where=SiteText.screen();
    DeveloperDesk.open();
    LoginsDesk.open();
    OfficialsDesk.open();
    if(AcademicPublicationControl.isDeveloper()&&!AcademicPublicationControl.developer().connected)page='keys';
    Object.keys(notes).forEach(item=>{notes[item]=null});
    refresh();
  }
  function clear(){
    DeveloperDesk.clear();
    LoginsDesk.clear();
    OfficialsDesk.clear();
    Object.keys(drafts).forEach(item=>delete drafts[item]);
    ['adPhotoAccess','adPhotoHead','adPhotoList','adPageText'].forEach(id=>{const element=$(id);if(element){element.innerHTML='';element.adHtml=null}});
  }
  return{open,draw,refresh,clear};
})();

/* =========================================================
   V195 — DEVELOPER: the passwords (fourth page of the admin window)
   The PIN and both passwords are checked by Foto_dan_Teks.gs only.
   Nothing about them, not even a hash, is kept in this file.
   ========================================================= */
const DeveloperDesk=(()=>{
  const P=AcademicPublicationControl;
  let busy='';
  const field=(id,label,pin,auto)=>'<label for="'+id+'">'+label+'</label><input id="'+id+'" type="password" autocomplete="'+(auto||'new-password')+'"'+(pin?' inputmode="numeric" maxlength="8" class="keyPin"':' maxlength="64"')+'>';
  const card=(kind,title,words,fields,label,off)=>'<form class="adCard phForm keyCard" data-key-form="'+kind+'" novalidate><h3>'+title+'</h3><p class="adText">'+words+'</p>'+
    (off?'':fields+'<p class="adNote keyNote" role="status" hidden></p><div class="phBtns"><button type="button" class="adBtn is-quiet keyShow" aria-pressed="false">Show</button><button type="submit" class="adBtn is-gold">'+label+'</button></div>')+'</form>';
  function html(){
    const state=P.developer(),changed=formatAdminTimestamp(state.adminChanged);
    return (state.connected?'':card('connect','Connect the Admin Features','Enter the current admin password once. From then on your PIN opens every admin feature.',field('keyNow','Current admin password',false,'off'),'Connect'))+
      card('admin','Admin Password',!state.connected?'Connect the admin features first.':(changed?'Last changed '+escapeHtml(changed)+'.':'Still the original password.')+' A new password replaces the old one at once.',
        field('keyNext','New password')+field('keyAgain','Repeat new password'),'Change Password',!state.connected)+
      card('pin','Developer PIN',state.firstPin?'You are still using the first PIN. Please choose your own.':'Eight digits that only you know.',
        field('pinNow','Current PIN',true,'off')+field('pinNext','New PIN',true)+field('pinAgain','Repeat new PIN',true),'Change PIN');
  }
  function draw(){
    const page=$('adPageKeys');
    if(page&&P.isDeveloper()&&!page.firstElementChild)page.innerHTML=html();
  }
  function say(kind,words,bad){
    const form=$('adPageKeys').querySelector('[data-key-form="'+kind+'"]'),note=form&&form.querySelector('.keyNote');
    if(!note)return;
    note.hidden=!words;note.textContent=words;note.classList.toggle('is-bad',Boolean(bad));
  }
  function wait(kind,on){
    busy=on?kind:'';
    const page=$('adPageKeys');
    page.querySelectorAll('button[type=submit]').forEach(button=>{button.disabled=on});
    const button=page.querySelector('[data-key-form="'+kind+'"] button[type=submit]');
    if(!button)return;
    if(on){button.dataset.label=button.textContent;button.textContent='Checking…'}
    else if(button.dataset.label)button.textContent=button.dataset.label;
  }
  const value=id=>$(id)?$(id).value:'';
  /* what can be seen to be wrong without asking the server */
  const CHECK={
    connect:()=>value('keyNow')?'':'Enter the current admin password.',
    admin:()=>value('keyNext').length<8?'The new password needs at least 8 characters.':value('keyNext')!==value('keyAgain')?'The two new passwords are not the same.':'',
    pin:()=>!/^\d{8}$/.test(value('pinNow'))?'Enter your current 8-digit PIN.':!/^\d{8}$/.test(value('pinNext'))?'The new PIN needs exactly 8 digits.':value('pinNext')!==value('pinAgain')?'The two new PINs are not the same.':''
  };
  const SEND={
    connect:async()=>{await SiteBackend.admin('developerConnect',{adminPassword:value('keyNow')});P.noteDeveloper({connected:true});return'Connected. Your PIN now opens every admin feature.'},
    admin:async()=>{const answer=await SiteBackend.admin('developerSetAdminPassword',{next:value('keyNext')});P.noteDeveloper({adminChanged:answer.adminChanged});return'Changed. Give the new password to your administrators.'},
    pin:async()=>{const answer=await SiteBackend.admin('developerSetPin',{pin:value('pinNow'),next:value('pinNext')});P.renewDeveloper(answer);return'Changed. Use the new PIN from now on.'}
  };
  async function submit(event){
    const form=event.target.closest('[data-key-form]');
    if(!form)return;
    event.preventDefault();
    if(busy||!P.isDeveloper())return;
    const kind=form.dataset.keyForm,wrong=CHECK[kind]();
    if(wrong){say(kind,wrong,true);return}
    say(kind,'');wait(kind,true);
    try{
      const words=await SEND[kind]();
      if(!P.isDeveloper())return;
      wait(kind,false);
      $('adPageKeys').innerHTML=html();
      say(kind==='connect'?'admin':kind,words);
      if(kind==='connect')AdminDesk.refresh(true);
    }catch(error){
      wait(kind,false);
      say(kind,String(error&&error.message||error),true);
    }
  }
  function press(event){
    const button=event.target.closest('.keyShow');
    if(!button)return;
    const show=button.getAttribute('aria-pressed')!=='true';
    button.setAttribute('aria-pressed',String(show));
    button.textContent=show?'Hide':'Show';
    button.closest('form').querySelectorAll('input').forEach(input=>{input.type=show?'text':'password'});
  }
  function type(event){
    const input=event.target;
    if(input.classList.contains('keyPin')){const digits=input.value.replace(/\D/g,'').slice(0,8);if(digits!==input.value)input.value=digits}
    const form=input.closest('[data-key-form]');
    if(form)say(form.dataset.keyForm,'');
  }
  function open(){
    const page=$('adPageKeys');
    if(!page.keyBound){page.keyBound=true;page.addEventListener('submit',submit);page.addEventListener('click',press);page.addEventListener('input',type)}
    busy='';
    page.innerHTML=P.isDeveloper()?html():'';
  }
  function clear(){const page=$('adPageKeys');if(page)page.innerHTML='';busy=''}
  return{open,draw,clear};
})();

/* =========================================================
   V210 — LOGINS: the ID and password of every student (admin and developer)
   Read by Foto_dan_Teks.gs from the login sheet, only after the
   administrator password or developer PIN was accepted. Nothing is kept in
   this browser: the list disappears with the admin window.
   ========================================================= */
/* the text goes to the clipboard, also where the browser has no clipboard of its own */
async function copyPlainText(value){
  try{if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(value);return true}}catch(error){}
  const source=document.activeElement,area=document.createElement('textarea');
  area.value=value;area.readOnly=true;area.setAttribute('aria-hidden','true');
  area.style.cssText='position:fixed!important;left:0!important;top:0!important;width:1px!important;height:1px!important;padding:0!important;border:0!important;opacity:0!important;font-size:16px!important';
  document.body.appendChild(area);area.select();area.setSelectionRange(0,value.length);
  let done=false;
  try{done=document.execCommand('copy')}catch(error){}
  area.remove();
  if(source&&source.focus)source.focus({preventScroll:true});
  return done;
}
/* an old Foto_dan_Teks.gs does not know the new commands */
function serverIsOld(error){
  const words=String(error&&error.message||error||'');
  return /unknown|unsupported|invalid action|not recogni[sz]ed/i.test(words)?'Update Foto_dan_Teks.gs in Apps Script and deploy a new version first.':words;
}

const LoginsDesk=(()=>{
  const P=AcademicPublicationControl;
  let state=null,loading=false,problem='',query='',hidden=false,editing=false,note=null,saving=false,round=0;
  const key=id=>String(id||'').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
  const plain=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const root=()=>$('adPageLogins');
  const button=(action,label,look,extra)=>'<button type="button" class="adBtn is-'+look+'" data-lg="'+action+'"'+(extra||'')+'>'+label+'</button>';
  function people(){
    const roster=new Map((GakuseiRoster.rows()||[]).map(row=>[key(row.nomorId),row]));
    return state.rows.map(([id,name,password])=>{const row=roster.get(key(id));return{id,password,row,name:row&&row.namaLatin||name||id,house:row?PhoneApp.houseOf(row):''}});
  }
  function rowsHtml(){
    const words=plain(query),all=people(),rows=all.filter(item=>!words||plain(item.name).includes(words)||plain(item.id).includes(words));
    if(!rows.length)return '<p class="adEmpty">Nothing matches “'+escapeHtml(query)+'”.</p>';
    return '<ol class="adRows">'+rows.map(item=>{
      const index=all.indexOf(item),initial=String(item.name).trim().charAt(0)||'?';
      return '<li class="adRow lgRow"><span class="adFace'+(item.house?' dorm-'+item.house:'')+'" aria-hidden="true"><b>'+escapeHtml(initial)+'</b>'+(item.row&&(item.row.photoUrls||[]).length?gradImage(PhoneApp.sized(item.row.photoUrls,120),''):'')+'</span>'+
        '<div class="adWho">'+(item.row?'<button type="button" data-open-student="'+escapeHtml(item.row.nomorId)+'" title="Open student record">'+escapeHtml(item.name)+'</button>':'<strong>'+escapeHtml(item.name)+'</strong>')+'<em>'+escapeHtml(item.id)+'</em></div>'+
        '<code class="lgPass">'+(hidden?'••••••••':escapeHtml(item.password))+'</code>'+
        '<div class="adDo">'+button('copy','Copy','thin',' data-index="'+index+'" aria-label="Copy the login of '+escapeHtml(item.name)+'"')+'</div></li>';
    }).join('')+'</ol>';
  }
  function connectHtml(){
    const has=Boolean(state&&state.found);
    return '<form class="adCard phForm keyCard lgForm" novalidate><h3>'+(has?'Use Another Sheet':'Connect the Login Sheet')+'</h3><p class="adText">'+(has?'The list comes from another Google Sheet from then on.':'No sheet with an ID column and a password column was found. Paste the link of the one that holds the login data.')+'</p>'+
      '<label for="lgLink">Link of the Google Sheet</label><input id="lgLink" type="url" autocomplete="off" placeholder="https://docs.google.com/spreadsheets/d/…"><label for="lgTab">Tab name (optional)</label><input id="lgTab" type="text" maxlength="80" autocomplete="off">'+
      '<p class="adNote is-bad" role="alert"'+(note&&note.bad?'':' hidden')+'>'+escapeHtml(note&&note.bad?note.text:'')+'</p><div class="phBtns">'+(has?button('cancel','Cancel','quiet'):button('auto','Search Again','quiet'))+'<button type="submit" class="adBtn is-gold"'+(saving?' disabled':'')+'>'+(saving?'Checking…':'Connect')+'</button></div></form>';
  }
  function html(){
    if(!state&&loading)return '<div class="adWait"><i></i><i></i><i></i></div>';
    if(problem)return '<section class="adCard adSetup"><h3>The list could not be opened</h3><p class="adText">'+escapeHtml(problem)+'</p>'+button('again','Try Again','line')+'</section>';
    if(!state)return '';
    if(!state.found)return P.isDeveloper()?connectHtml():'<section class="adCard adSetup"><h3>Not connected yet</h3><p class="adText">The sheet with the login data was not found. The developer can connect it on this page.</p></section>';
    if(editing)return connectHtml();
    return (state.open?'<p class="lgOpen" role="alert"><b>Anyone with the link can open this sheet.</b> Set its sharing to Restricted in Google Sheets, or other people could read these passwords.</p>':'')+
      '<section class="adCard adRequests lgCard" aria-label="Student logins"><div class="lgHead"><div class="adHead"><h3>Student Logins <b>'+state.rows.length+'</b></h3><input type="search" class="adFind" placeholder="Find a name or ID" aria-label="Find a name or ID" autocomplete="off" value="'+escapeHtml(query)+'"></div>'+
      '<div class="lgBar"><p>From “'+escapeHtml(state.tab)+'” in <a href="'+escapeHtml(state.link)+'" target="_blank" rel="noopener noreferrer">'+escapeHtml(state.book)+'</a></p>'+(P.isDeveloper()?button('edit','Change Sheet','text'):'')+button('hide',hidden?'Show Passwords':'Hide Passwords','text')+'</div>'+
      '<p class="adNote" role="status"'+(note?'':' hidden')+'>'+escapeHtml(note?note.text:'')+'</p></div><div class="lgList">'+rowsHtml()+'</div></section>';
  }
  function draw(){
    const page=root();
    if(!page||page.hidden)return;
    const field=page.querySelector('.adFind'),typing=field&&field===document.activeElement,now=html();
    if(page.adHtml===now)return;
    page.adHtml=now;page.innerHTML=now;
    bindGradImages(page);
    if(typing){const next=page.querySelector('.adFind');if(next){next.focus({preventScroll:true});next.setSelectionRange(query.length,query.length)}}
  }
  function drawList(){const list=root().querySelector('.lgList');if(!list)return;list.innerHTML=rowsHtml();bindGradImages(list);list.scrollTop=0;root().adHtml=null}
  async function load(again){
    if(loading||state&&!again)return;
    const mine=++round;
    loading=true;problem='';draw();
    try{const [answer]=await Promise.all([SiteBackend.admin('adminLogins',{},60000),GakuseiRoster.load?GakuseiRoster.load().catch(()=>null):null]);if(mine===round)state=answer}
    catch(error){if(mine===round)problem=serverIsOld(error)}
    if(mine!==round)return;
    loading=false;draw();
  }
  async function connect(link,tab){
    if(saving)return;
    if(link!==null&&!/\/d\/[\w-]{25,}|^[\w-]{25,}$/.test(link)){note={text:'Paste the full link of the Google Sheet.',bad:true};draw();return}
    const mine=round;
    saving=true;note=null;
    const send=root().querySelector('[type=submit]');if(send){send.disabled=true;send.textContent='Checking…'}
    try{
      const answer=await SiteBackend.admin('developerSetLoginSheet',{link:link||'',tab:tab||''},60000);
      if(mine!==round)return;
      state=answer;editing=false;
      note=answer.found?{text:'Connected. '+answer.rows.length+' logins found.'}:{text:'Nothing was found by itself. Paste the link of the sheet.',bad:true};
    }catch(error){
      if(mine!==round)return;
      note={text:serverIsOld(error),bad:true};
      saving=false;
      const line=root().querySelector('.lgForm .adNote');
      if(line){line.hidden=false;line.textContent=note.text;send.disabled=false;send.textContent='Connect';return}
    }
    saving=false;draw();
  }
  async function press(event){
    const element=event.target.closest('[data-lg]');
    if(!element||element.disabled||!P.isAdmin())return;
    const action=element.dataset.lg;
    if(action==='copy'){
      const item=people()[Number(element.dataset.index)],done=item&&await copyPlainText('ID: '+item.id+'\nPassword: '+item.password);
      element.textContent=done?'Copied':'Not copied';element.classList.toggle('is-done',Boolean(done));
      clearTimeout(element.lgTimer);element.lgTimer=setTimeout(()=>{element.textContent='Copy';element.classList.remove('is-done')},1600);
      return;
    }
    if(action==='hide'){hidden=!hidden;note=null}
    else if(action==='edit'){editing=true;note=null}
    else if(action==='cancel'){editing=false;note=null}
    else if(action==='again'){load(true);return}
    else if(action==='auto'){connect(null);return}
    draw();
  }
  function open(){
    const page=root();
    if(!page.lgBound){
      page.lgBound=true;
      page.addEventListener('click',press);
      page.addEventListener('input',event=>{if(event.target.classList.contains('adFind')){query=event.target.value;drawList()}});
      page.addEventListener('submit',event=>{event.preventDefault();connect($('lgLink').value.trim(),$('lgTab').value.trim())});
    }
    clear();
  }
  /* shown: the page is on screen, so the list is fetched now and not before */
  function show(){draw();load()}
  function clear(){round++;state=null;loading=false;saving=false;problem='';query='';editing=false;note=null;const page=root();if(page){page.innerHTML='';page.adHtml=null}}
  return{open,show,draw,clear,refresh:()=>{if(state||problem)load(true)}};
})();

/* =========================================================
   V210 — OFFICIALS: headmasters and student affairs, with their hanko.
   V217 — the words beside the hanko (name and title) can be edited, also those
   of the built-in officials
   Kept by the developer (row "officials" of the tab SITE TEXT). A page about
   one semester carries the officials of that semester; the results page of a
   graduate those who were in office on the graduation date.
   ========================================================= */
const SchoolOfficials=(()=>{
  const ROLES={headmaster:'Headmaster',affairs:'Student Affairs'};
  /* used for every semester nobody was entered for */
  const FIRST={headmaster:{name:'Ryoumen Shō',stamp:'headmasterStampUrls'},affairs:{name:'Student Affairs Office',stamp:'studentAffairsStampUrls'}};
  /* the server keeps one text per person; a title of its own stands behind the name */
  const SPLIT='¦',MOST=70,pack=item=>item.title&&item.title!==ROLES[item.role]?item.name+' '+SPLIT+' '+item.title:item.name;
  const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?String(value):'';
  function list(){
    let rows=[];
    try{rows=JSON.parse(SiteText.raw('officials')||'[]')}catch(error){}
    return (Array.isArray(rows)?rows:[]).filter(item=>item&&ROLES[item.role]&&item.name&&Number(item.from)>0).map(item=>({
      id:String(item.id||''),role:item.role,name:String(item.name).split(SPLIT)[0].trim(),title:(String(item.name).split(SPLIT)[1]||'').trim()||ROLES[item.role],from:Number(item.from),to:item.ongoing?0:Number(item.to)||0,ongoing:Boolean(item.ongoing),start:day(item.start),end:item.ongoing?'':day(item.end),
      hanko:item.hanko&&typeof item.hanko==='object'?item.hanko:null}));
  }
  const urlsOf=item=>{
    const mark=item.hanko;
    if(!mark)return[];
    const fresh=Date.now()-savedAt<180000&&mark.raw;
    /* the built-in hanko is a picture on Drive, which has more than one address */
    const drive=mark.drive||(String(mark.url||'').match(/(?:[?&]id=|\/d\/)([\w-]{15,80})/)||[])[1];
    return (fresh?[mark.raw,mark.url]:[mark.url,mark.raw]).concat(drive?GakuseiDataService.driveImageUrls(drive,'w1000'):[]).filter(value=>/^https:\/\//.test(String(value||'')));
  };
  let savedAt=0;
  const later=(a,b)=>b.from-a.from||String(b.start).localeCompare(String(a.start));
  const person=(role,item)=>item?{name:item.name,title:item.title,stamps:urlsOf(item)}:{name:FIRST[role].name,title:ROLES[role],stamps:GakuseiDataService.schoolStamps()[FIRST[role].stamp]};
  const atSemester=(role,number,only)=>list().filter(item=>item.role===role&&item.from<=number&&(item.ongoing||item.to>=number)&&(!only||only(item))).sort(later)[0]||null;
  function atDate(role,date){
    const rows=list().filter(item=>item.role===role&&item.start).sort((a,b)=>b.start.localeCompare(a.start));
    return rows.find(item=>item.start<=date&&(item.ongoing||!item.end||item.end>=date))||null;
  }
  const pair=find=>({headmaster:person('headmaster',find('headmaster')),affairs:person('affairs',find('affairs'))});
  return{
    ROLES,FIRST,SPLIT,MOST,pack,list,urlsOf,
    noteSaved(){savedAt=Date.now()},
    /* number: 24 for 24 A.R. */
    semester:number=>pair(role=>atSemester(role,Number(number)||0)),
    /* date: YYYY-MM-DD; the semester only decides for people whose dates were left out */
    date:(date,number)=>pair(role=>date?atDate(role,date)||atSemester(role,Number(number)||0,item=>!item.start):atSemester(role,Number(number)||0)),
    current:number=>pair(role=>list().filter(item=>item.role===role&&item.ongoing).sort(later)[0]||atSemester(role,Number(number)||0))
  };
})();

const OfficialsDesk=(()=>{
  const P=AcademicPublicationControl,O=SchoolOfficials;
  let form=null,ask='',busy='',note=null;
  const root=()=>$('adPageOfficials');
  const button=(action,label,look,extra)=>'<button type="button" class="adBtn is-'+look+'" data-of="'+action+'"'+(extra||'')+'>'+label+'</button>';
  const semester=number=>number+' A.R.';
  const words=value=>{const date=value?new Date(value+'T00:00:00Z'):null;return date&&!isNaN(date)?date.toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):''};
  const before=value=>{const date=new Date(value+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-1);return date.toISOString().slice(0,10)};
  /* every semester there is, the one after it, and those already in use */
  function semesters(){
    const known=P.getCatalogSnapshot().map(item=>Number(item.semesterNumber)).filter(value=>value>0),all=new Set(known);
    O.list().forEach(item=>{all.add(item.from);if(item.to)all.add(item.to)});
    if(known.length)all.add(Math.max(...known)+1);
    return Array.from(all).sort((a,b)=>b-a);
  }
  const of=role=>O.list().filter(item=>item.role===role).sort((a,b)=>b.from-a.from||String(b.start).localeCompare(String(a.start)));
  /* the one still in office whose term ends when this new one begins */
  const leaving=()=>form&&form.from?of(form.role).find(item=>item.id!==form.id&&item.ongoing&&item.from<Number(form.from)):null;

  function rowHtml(item){
    const stamps=O.urlsOf(item),asking=ask===item.id;
    return '<li class="adRow ofRow'+(asking?' is-ask':'')+'"><span class="ofHanko">'+(stamps.length?gradImage(stamps,''):'<i>No hanko</i>')+'</span>'+
      '<div class="adWho"><strong>'+escapeHtml(item.name)+(item.ongoing?' <span class="ofNow">In office</span>':'')+'</strong><em>'+escapeHtml(item.title)+', '+semester(item.from)+' – '+(item.ongoing?'now':semester(item.to))+'</em><em>'+(item.start?words(item.start)+' – '+(item.ongoing?'now':words(item.end)||'no last day'):'No dates yet. Graduation pages use the semester.')+'</em></div>'+
      '<div class="adDo">'+(busy===item.id?'<span>Removing…</span>':asking?'':button('edit','Edit','thin',' data-key="'+escapeHtml(item.id)+'" aria-label="Edit '+escapeHtml(item.name)+'"')+button('remove','Remove','thin is-red',' data-key="'+escapeHtml(item.id)+'" aria-label="Remove '+escapeHtml(item.name)+'"'))+'</div>'+
      (asking?'<div class="adAsk" role="group"><p>Remove '+escapeHtml(item.name)+'? Documents of these semesters go back to the built-in name and hanko.</p><div>'+button('no','Not Now','quiet')+button('yes','Yes, Remove','red')+'</div></div>':'')+'</li>';
  }
  function formHtml(){
    const role=O.ROLES[form.role],list=semesters(),old=leaving(),choose=(id,value,off)=>'<select id="'+id+'" data-value="'+(id==='ofFrom'?'from':'to')+'"'+(off?' disabled':'')+'><option value="">Choose</option>'+list.map(number=>'<option value="'+number+'"'+(Number(value)===number?' selected':'')+'>'+semester(number)+'</option>').join('')+'</select>';
    const stamps=form.image?[form.image]:form.hanko?O.urlsOf(form):[];
    return '<form class="adCard phForm keyCard ofForm" novalidate><h3>'+(form.id||form.first?'Edit ':'Add ')+role+'</h3>'+
      '<label for="ofName">'+(form.role==='affairs'?'Name or office':'Name')+'</label><input id="ofName" type="text" maxlength="70" autocomplete="off" data-value="name" value="'+escapeHtml(form.name)+'">'+
      '<label for="ofTitle">Title under the name</label><input id="ofTitle" type="text" maxlength="34" autocomplete="off" data-value="title" value="'+escapeHtml(form.title)+'" placeholder="'+role+'">'+
      '<span class="ofLabel" id="ofHankoLabel">Hanko</span><div class="ofStamp" role="group" aria-labelledby="ofHankoLabel"><span class="ofHanko is-big">'+(stamps.length?gradImage(stamps,''):'<i>No hanko</i>')+'</span><div>'+button('pick',stamps.length?'Choose Another':'Choose Picture','line')+(stamps.length?button('bare','Without Hanko','quiet'):'')+'<small>PNG or JPG. A white background is removed by itself.</small></div></div><input type="file" class="phFile" accept="image/png,image/jpeg,image/webp" aria-label="Choose a hanko picture" tabindex="-1">'+
      '<span class="ofLabel" id="ofLookLabel">On the documents</span><div class="ofLook" role="img" aria-labelledby="ofLookLabel"><canvas id="ofLook"></canvas></div>'+
      '<div class="ofPair"><div><label for="ofFrom">From semester</label>'+choose('ofFrom',form.from)+'</div><div><label for="ofTo">To semester</label>'+(form.ongoing?'<select id="ofTo" disabled><option>Now</option></select>':choose('ofTo',form.to))+'</div></div>'+
      '<label class="ofTick" for="ofOn"><input id="ofOn" type="checkbox" data-value="ongoing"'+(form.ongoing?' checked':'')+'><span>Still in office</span></label>'+
      '<div class="ofPair"><div><label for="ofStart">First day</label><input id="ofStart" type="date" data-value="start" value="'+escapeHtml(form.start)+'"></div><div><label for="ofEnd">Last day</label><input id="ofEnd" type="date" data-value="end" value="'+escapeHtml(form.ongoing?'':form.end)+'"'+(form.ongoing?' disabled':'')+'></div></div>'+
      '<p class="ofHint">The semesters decide who signs a semester page. The dates decide who signs the results page of a graduate, by the graduation date.</p>'+
      (old?'<p class="ofHint is-gold">Saving this also ends the term of '+escapeHtml(old.name)+' at '+semester(Number(form.from)-1)+(form.start?', '+words(before(form.start)):'')+'.</p>':'')+
      '<p class="adNote is-bad" role="alert"'+(form.wrong?'':' hidden')+'>'+escapeHtml(form.wrong||'')+'</p>'+
      '<div class="phBtns">'+button('cancel','Cancel','quiet',busy?' disabled':'')+'<button type="submit" class="adBtn is-gold"'+(busy?' disabled':'')+'>'+(busy==='save'?'Saving…':'Save')+'</button></div></form>';
  }
  function html(){
    if(form)return formHtml();
    return (note?'<p class="adNote'+(note.bad?' is-bad':'')+' ofNote" role="status">'+escapeHtml(note.text)+'</p>':'')+Object.keys(O.ROLES).map(role=>{
      const rows=of(role);
      return '<section class="adCard ofCard" aria-label="'+O.ROLES[role]+'"><div class="ofHead"><h3>'+O.ROLES[role]+'</h3>'+button('add','Add','line',' data-key="'+role+'" aria-label="Add '+O.ROLES[role]+'"')+'</div>'+
        (rows.length?'<ol class="adRows">'+rows.map(rowHtml).join('')+'</ol>':'<ol class="adRows"><li class="adRow ofRow"><span class="ofHanko">'+gradImage(GakuseiDataService.schoolStamps()[O.FIRST[role].stamp],'')+'</span><div class="adWho"><strong>'+escapeHtml(O.FIRST[role].name)+'</strong><em>'+O.ROLES[role]+'. Built in, signs every semester until you change it.</em></div><div class="adDo">'+button('first','Edit','thin',' data-key="'+role+'" aria-label="Edit '+escapeHtml(O.FIRST[role].name)+'"')+'</div></li></ol>')+'</section>';
    }).join('');
  }
  /* the signature as it will be printed, drawn by the book itself */
  let turn=0,waiting=0;const seen=new Map();
  async function look(){
    const mine=form,now=++turn;
    if(!mine||!$('ofLook'))return;
    const person={name:mine.name.trim()||'Name',title:mine.title.trim()||O.ROLES[mine.role],image:null},urls=mine.image?[mine.image]:mine.hanko?O.urlsOf(mine):[],key=urls.join('|');
    await loadDecreeFonts(person.name+person.title+' ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    if(key&&!seen.has(key)){if(seen.size>8)seen.clear();seen.set(key,await bookImage(urls,true))}
    if(now!==turn||form!==mine||!$('ofLook'))return;
    person.image=seen.get(key)||null;
    BookPages.card($('ofLook'),person);
  }
  function draw(){
    const page=root();
    if(!page||page.hidden||!P.isDeveloper())return;
    const now=html();
    if(page.adHtml===now)return;
    const field=page.contains(document.activeElement)?document.activeElement.id:'';
    page.adHtml=now;page.innerHTML=now;
    bindGradImages(page);
    if(field&&$(field))$(field).focus({preventScroll:true});
    look();
  }

  /* the red of the stamp stays, white paper around it becomes see-through, empty edges go */
  async function readHanko(file){
    const url=URL.createObjectURL(file),image=new Image();
    try{
      await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url});
      const ratio=Math.min(1,900/Math.max(image.naturalWidth,image.naturalHeight)),w=Math.max(1,Math.round(image.naturalWidth*ratio)),h=Math.max(1,Math.round(image.naturalHeight*ratio));
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.imageSmoothingQuality='high';context.drawImage(image,0,0,w,h);
      const pixels=context.getImageData(0,0,w,h),data=pixels.data;
      let clear=0;
      for(let i=3;i<data.length;i+=4)if(data[i]<250)clear++;
      if(clear<w*h*.02)for(let i=0;i<data.length;i+=4){
        const light=Math.min(data[i],data[i+1],data[i+2]),alpha=Math.min(1,Math.max(0,(243-light)/150));
        if(alpha>0)for(let c=0;c<3;c++)data[i+c]=Math.max(0,Math.min(255,(data[i+c]-255*(1-alpha))/alpha));
        data[i+3]=Math.round(alpha*255);
      }
      let left=w,right=-1,topEdge=h,bottom=-1;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(data[(y*w+x)*4+3]>26){if(x<left)left=x;if(x>right)right=x;if(y<topEdge)topEdge=y;if(y>bottom)bottom=y}
      if(right<0)throw new Error('empty');
      context.putImageData(pixels,0,0);
      const cw=right-left+1,ch=bottom-topEdge+1,fit=Math.min(1,420/Math.max(cw,ch)),out=document.createElement('canvas');
      out.width=Math.max(1,Math.round(cw*fit));out.height=Math.max(1,Math.round(ch*fit));
      const pen=out.getContext('2d');pen.imageSmoothingQuality='high';
      pen.drawImage(canvas,left,topEdge,cw,ch,0,0,out.width,out.height);
      return out.toDataURL('image/png');
    }finally{URL.revokeObjectURL(url)}
  }

  async function store(list,name){
    busy=name;draw();
    try{
      const answer=await SiteBackend.admin('developerSaveOfficials',{value:JSON.stringify(list.map(item=>Object.assign({},item,{name:O.pack(item),title:undefined})))},60000);
      O.noteSaved();
      SiteText.hold('officials',answer.value);
      busy='';
      return true;
    }catch(error){
      busy='';
      const text='Not saved. '+serverIsOld(error);
      if(form)form.wrong=text;else note={text,bad:true};
      return false;
    }
  }
  const wrongIn=item=>!item.name.trim()?'Enter the name.':O.pack({role:item.role,name:item.name.trim(),title:item.title.trim()}).length>O.MOST?'Name and title together are too long. Shorten one of them.':!item.from?'Choose the first semester.':!item.ongoing&&!item.to?'Choose the last semester, or tick Still in office.':!item.ongoing&&Number(item.to)<Number(item.from)?'The last semester comes before the first one.':
    !item.ongoing&&item.start&&!item.end?'Enter the last day too.':!item.ongoing&&item.end&&!item.start?'Enter the first day too.':!item.ongoing&&item.end&&item.end<item.start?'The last day comes before the first day.':'';
  async function save(){
    if(busy||!form)return;
    form.wrong=wrongIn(form);
    if(form.wrong){draw();return}
    const old=leaving(),mine={id:form.id,role:form.role,name:form.name.trim(),title:form.title.trim(),from:Number(form.from),to:form.ongoing?0:Number(form.to),ongoing:form.ongoing,start:form.start,end:form.ongoing?'':form.end,hanko:form.image?null:form.hanko};
    if(form.image)mine.image=form.image;
    const rest=O.list().filter(item=>item.id!==form.id).map(item=>old&&item.id===old.id?Object.assign({},item,{ongoing:false,to:mine.from-1,end:item.start&&mine.start?before(mine.start):''}):item);
    const name=mine.name;
    if(await store(rest.concat(mine),'save')){form=null;note={text:name+' is saved. Documents use it from now on.'};root().scrollTop=0}
    draw();
  }
  async function drop(id){
    const item=O.list().find(entry=>entry.id===id);
    if(item&&await store(O.list().filter(entry=>entry.id!==id),id))note={text:item.name+' was removed.'};
    draw();
  }
  function press(event){
    const element=event.target.closest('[data-of]');
    if(!element||element.disabled||busy||!P.isDeveloper())return;
    const action=element.dataset.of,name=element.dataset.key||'',was=ask;
    ask='';
    if(action!=='pick'&&action!=='bare')note=null;
    if(action==='add')form={id:'',role:name,name:'',title:O.ROLES[name],from:'',to:'',ongoing:true,start:'',end:'',hanko:null,image:'',wrong:''};
    else if(action==='edit'){const item=O.list().find(entry=>entry.id===name);if(item)form=Object.assign({image:'',wrong:''},item)}
    else if(action==='first'){
      /* a copy of the built-in one that signs every semester there is */
      const known=semesters(),stamp=GakuseiDataService.schoolStamps()[O.FIRST[name].stamp].find(url=>/^https:/.test(url));
      form={id:'',first:true,role:name,name:O.FIRST[name].name,title:O.ROLES[name],from:known.length?known[known.length-1]:1,to:'',ongoing:true,start:'',end:'',hanko:stamp?{url:stamp}:null,image:'',wrong:''};
    }
    else if(action==='remove')ask=name;
    else if(action==='yes'){drop(was);return}
    else if(action==='cancel')form=null;
    else if(action==='pick'){root().querySelector('.phFile').click();return}
    else if(action==='bare'){form.image='';form.hanko=null}
    draw();
    if(action==='add'||action==='edit'||action==='first'){const card=document.querySelector('.adminModalCard');if(PhoneApp.isPhone()&&card)card.scrollTop=0;if(!PhoneApp.isPhone())$('ofName').focus()}
  }
  async function change(event){
    const field=event.target;
    if(!form)return;
    if(field.type==='file'){
      const file=field.files&&field.files[0],mine=form;
      if(!file)return;
      try{const image=await readHanko(file);if(form!==mine)return;form.image=image;form.wrong=''}
      catch(error){if(form!==mine)return;form.wrong='This picture could not be used. Choose a PNG or JPG of the hanko.'}
      draw();
      return;
    }
    const name=field.dataset.value;
    if(!name)return;
    form[name]=field.type==='checkbox'?field.checked:field.value.split(O.SPLIT).join('');
    form.wrong='';
    /* the words are typed without drawing the form again; the picture of them follows */
    const words=name==='name'||name==='title';
    if(event.type==='change'&&!words)draw();
    else{root().adHtml=null;if(words){clearTimeout(waiting);waiting=setTimeout(look,160)}}
  }
  function open(){
    const page=root();
    if(!page.ofBound){
      page.ofBound=true;
      page.addEventListener('click',press);
      page.addEventListener('input',event=>{if(/^(name|title)$/.test(event.target.dataset.value))change(event)});
      page.addEventListener('change',change);
      page.addEventListener('submit',event=>{event.preventDefault();save()});
      SiteText.onChange(()=>{if(!form)draw()});
    }
    clear();
  }
  function clear(){form=null;ask='';busy='';note=null;const page=root();if(page){page.innerHTML='';page.adHtml=null}}
  return{open,draw,clear};
})();

/* ---------- the login window: administrator or developer ---------- */
let adminLoginRole='admin';
function setAdminRole(role){
  adminLoginRole=role==='developer'?'developer':'admin';
  const developer=adminLoginRole==='developer',input=$('adminPasswordInput');
  document.querySelectorAll('#adminRole [data-role]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.role===adminLoginRole)));
  text('adminPasswordLabel',developer?'Developer PIN':'Admin password');
  input.placeholder=developer?'8 digits':'Enter administrator password';
  input.setAttribute('aria-label',developer?'Developer PIN, 8 digits':'Administrator password');
  input.classList.toggle('keyPin',developer);
  if(developer){input.setAttribute('inputmode','numeric');input.setAttribute('maxlength','8')}
  else{input.removeAttribute('inputmode');input.removeAttribute('maxlength')}
  input.value='';
  resetPasswordVisibility('adminPasswordInput');
  text('adminLoginMessage','');
  text('adminModalTitle',developer?'Developer Login':'Admin Login');
  text('adminModalSubtitle',developer?'For the developer of this site only.':'For administrators of Mahoutokoro only.');
}
document.addEventListener('input',event=>{
  const input=event.target;
  if(input.id!=='adminPasswordInput')return;
  text('adminLoginMessage','');
  if(adminLoginRole!=='developer')return;
  const digits=input.value.replace(/\D/g,'').slice(0,8);
  if(digits!==input.value)input.value=digits;
});

/* =========================================================
   ADMIN UI — Academic Record publication
   ========================================================= */
function updateAdminAccessButton(){
  const item=$('generalAdminMenuItem');
  const title=$('generalAdminMenuTitle');
  const description=$('generalAdminMenuText');
  const active=AcademicPublicationControl.isAdmin(),developer=AcademicPublicationControl.isDeveloper();

  if(item){
    item.classList.toggle('is-authenticated',active);
    item.setAttribute('aria-label',developer?'Open Developer':active?'Open Admin':'Login as Admin');
  }
  if(title)title.textContent=developer?'DEVELOPER':active?'ADMIN':'LOGIN AS ADMIN';
  if(description)description.textContent=developer
    ?'All admin features, site text and passwords'
    :active?'Publish Academic Records and manage SOA'
    :'For administrators and the developer';
  syncGeneralLogoutOption();
}

function openAdminFromGeneralMenu(){
  closeGeneralMenu();
  openAdminPanel();
}

function formatAdminTimestamp(value){
  if(!value)return '';
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return String(value);
  try{return new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short'}).format(date)}catch(error){return date.toLocaleString()}
}

function normalizeAdminSOASemester(value){
  const text=String(value==null?'':value).normalize('NFKC').toUpperCase().trim();
  const match=text.match(/(\d{1,3})\s*A\s*\.?\s*R\s*\.?/);
  return match?Number(match[1])+' A.R.':text;
}

function adminSOASemesterNumber(value){
  const match=normalizeAdminSOASemester(value).match(/^(\d{1,3})\s+A\.R\.$/);
  return match?Number(match[1]):-1;
}

/* =========================================================
   V188 — ADMIN DESK
   One place for the three things an administrator does:
   publish a semester, open or close SOA, look after the requests.
   Nothing waits for a Save button. What every student would notice
   is asked once more on the spot; the small switches work at once.
   ========================================================= */
const AdminDesk=(()=>{
  const FRESH_MS=60000,SETTLE_MS=600;
  let catalog=null,catalogError='',settingsAt=0;
  let accessError='',accessBusy='';
  let recap=null,recapError='';
  let loading=null,older=false,ask='';
  let semester='CURRENT',tab='all',query='';
  const want=new Map(),annulling=new Set();
  let saving=false,timer=0;
  const notes={};

  const P=AcademicPublicationControl;
  const numberOf=item=>Number(item&&item.semesterNumber);
  const newest=()=>catalog&&catalog.length?catalog[0]:null;
  const visible=number=>P.isPublished(number,newest()?numberOf(newest()):-1);
  const wished=number=>want.has(number)?want.get(number):visible(number);
  const labelOf=number=>{const item=(catalog||[]).find(entry=>numberOf(entry)===number);return item&&item.sheetName||number+' A.R.'};
  const reason=error=>String(error&&error.message||error||'').trim();
  const say=(card,text,bad)=>{notes[card]=text?{text,bad:Boolean(bad)}:null};
  const count=(number,word)=>number+' '+word+(number===1?'':'s');

  /* ---------- pieces ---------- */
  const button=(action,label,look,extra)=>'<button type="button" class="adBtn'+(look?' is-'+look:'')+'" data-ad="'+action+'"'+(extra||'')+'>'+label+'</button>';
  const noteHtml=card=>notes[card]?'<p class="adNote'+(notes[card].bad?' is-bad':'')+'">'+escapeHtml(notes[card].text)+'</p>':'';
  const askHtml=(text,yes,look)=>'<div class="adAsk" role="group"><p>'+text+'</p><div>'+button('no','Not Now','quiet')+button('yes',yes,look||'gold')+'</div></div>';
  const failHtml=text=>'<p class="adNote is-bad">'+escapeHtml(text)+'</p>'+button('refresh','Try Again','line');
  const stateHtml=(on,text)=>'<p class="adState'+(on?' is-on':'')+'">'+text+'</p>';
  const waitHtml=rows=>'<div class="adWait" aria-hidden="true">'+'<i></i>'.repeat(rows)+'</div>';

  /* ---------- 1. Academic Records ---------- */
  function recordsHtml(){
    const title='<h3>Academic Records</h3>',item=newest();
    if(!item)return title+(catalogError?failHtml(catalogError):waitHtml(3));
    const number=numberOf(item),name=escapeHtml(labelOf(number)),on=visible(number),busy=want.has(number);
    const rest=catalog.slice(1),hidden=rest.filter(entry=>!wished(numberOf(entry)));
    const told=!rest.length?'':!hidden.length?'All visible':hidden.length===rest.length?'All hidden'
      :hidden.length<4?hidden.map(entry=>escapeHtml(labelOf(numberOf(entry)))).join(', ')+' hidden':hidden.length+' of '+rest.length+' hidden';
    let html=title+'<div class="adNow"><strong>'+name+'</strong><span>Newest semester</span></div>'+
      stateHtml(on,on?'Visible to students':'Hidden from students');
    if(busy)html+='<button type="button" class="adBtn is-line" disabled>'+(want.get(number)?'Publishing…':'Hiding…')+'</button>';
    else if(ask==='newest')html+=on?askHtml('Hide '+name+' from every student?','Yes, Hide','red'):askHtml('Show '+name+' records to every student?','Yes, Publish');
    else html+=on?button('newest','Hide '+name,'line'):button('newest','Publish '+name,'gold');
    html+=noteHtml('records');
    if(rest.length){
      html+='<button type="button" class="adMore" data-ad="older" aria-expanded="'+older+'" aria-controls="adOlder"><span>Older semesters</span><em>'+told+'</em></button>';
      if(older)html+='<div id="adOlder" class="adOlder"><div class="adChips">'+rest.map(entry=>{
          const n=numberOf(entry),shown=wished(n);
          return '<button type="button" class="adChip'+(want.has(n)?' is-busy':'')+'" role="switch" aria-checked="'+shown+'" data-ad="one" data-key="'+n+'" title="'+(shown?'Visible to students':'Hidden from students')+'"><span>'+escapeHtml(labelOf(n))+'</span><i aria-hidden="true"></i></button>';
        }).join('')+'</div>'+
        (ask==='showall'?askHtml('Show all '+rest.length+' older semesters?','Yes, Show All')
          :ask==='hideall'?askHtml('Hide all '+rest.length+' older semesters from every student?','Yes, Hide All','red')
          :'<div class="adPair">'+button('showall','Show All','quiet',hidden.length?'':' disabled')+button('hideall','Hide All','quiet',hidden.length===rest.length?' disabled':'')+'</div>')+'</div>';
    }
    return html;
  }

  /* ---------- 2. SOA open / closed ---------- */
  function accessHtml(){
    const state=SOAAccessControl.getState(),title='<h3>SOA Access</h3>';
    if(accessError&&!accessBusy)return title+failHtml(accessError);
    if(!state.loaded)return title+waitHtml(2);
    const on=Boolean(state.enabled);
    return title+stateHtml(on,on?'Open':'Closed')+
      '<p class="adText">'+(on?'Students who are logged in can apply for SOA.':'Students cannot send new SOA requests.')+'</p>'+
      (accessBusy?'<button type="button" class="adBtn is-line" disabled>'+accessBusy+'</button>'
        :ask==='access'?(on?askHtml('Close SOA? New requests will be refused.','Yes, Close','red'):askHtml('Open SOA for every eligible student?','Yes, Open'))
        :on?button('access','Close SOA','line'):button('access','Open SOA','gold'))+
      noteHtml('access');
  }

  /* ---------- 3. the requests ---------- */
  const passed=row=>String(row&&row.status||'').toUpperCase()==='PASSED';
  const keyOf=row=>[row.studentId,row.submittedSemester,row.soaSemester,row.subject].map(value=>String(value==null?'':value)).join('|');
  const currentSemester=()=>normalizeAdminSOASemester(recap&&recap.currentSemester||'');
  function rowsOfSemester(){
    const rows=recap&&Array.isArray(recap.rows)?recap.rows:[];
    if(semester==='ALL')return rows.slice();
    const wanted=semester==='CURRENT'?currentSemester():semester;
    return rows.filter(row=>normalizeAdminSOASemester(row&&row.submittedSemester)===wanted);
  }
  function shownRows(){
    const words=query.normalize('NFKC').toLowerCase().trim();
    const rows=rowsOfSemester().filter(row=>tab==='all'||passed(row)===(tab==='passed'))
      .filter(row=>!words||[row.name,row.studentId,row.subject].some(value=>String(value||'').normalize('NFKC').toLowerCase().includes(words)));
    /* the ones that still need a look come first */
    return rows.filter(row=>!passed(row)).concat(rows.filter(passed));
  }
  function requestsHeadHtml(){
    const title='<h3>SOA Requests</h3>';
    if(!recap)return title;
    const now=currentSemester(),rows=rowsOfSemester(),done=rows.filter(passed).length;
    const others=Array.from(new Set((recap.availableSemesters||[]).map(normalizeAdminSOASemester).filter(name=>name&&name!==now))).sort((a,b)=>adminSOASemesterNumber(b)-adminSOASemesterNumber(a));
    if(semester!=='CURRENT'&&semester!=='ALL'&&!others.includes(semester))semester='CURRENT';
    const option=(value,label)=>'<option value="'+escapeHtml(value)+'"'+(value===semester?' selected':'')+'>'+escapeHtml(label)+'</option>';
    const tabs=[['all','All',rows.length],['waiting','Waiting',rows.length-done],['passed','Passed',done]];
    return '<div class="adHead">'+title+'<label class="adPick"><span>Applied in</span><select data-ad-field="semester">'+option('CURRENT',(now||'Current semester')+(now?' (current)':''))+others.map(name=>option(name,name)).join('')+option('ALL','All semesters')+'</select></label></div>'+
      '<div class="adBarRow"><div class="adTabs" role="group" aria-label="Status">'+tabs.map(([key,label,total])=>'<button type="button" data-ad="tab" data-key="'+key+'" aria-pressed="'+(tab===key)+'">'+label+' <b>'+total+'</b></button>').join('')+'</div>'+
      (rows.length>5||query?'<input type="search" class="adFind" data-ad-field="query" placeholder="Find a name, ID or subject" aria-label="Find a name, ID or subject" autocomplete="off">':'')+'</div>';
  }
  function faceHtml(row){
    const id=String(row.studentId||'').replace(/\s+/g,'').toUpperCase(),known=GakuseiRoster.rows()||[];
    const person=known.find(entry=>String(entry.nomorId||'').replace(/\s+/g,'').toUpperCase()===id);
    const letter=escapeHtml(String(row.name||'?').trim().charAt(0)||'?');
    return '<span class="adFace'+(person?' dorm-'+PhoneApp.houseOf(person):'')+'" aria-hidden="true"><b>'+letter+'</b>'+(person?gradImage(PhoneApp.sized(person.photoUrls||[],120),''):'')+'</span>';
  }
  function rowHtml(row){
    const key=keyOf(row),ok=passed(row),mark=value=>escapeHtml(String(value==null||value===''?'-':value));
    const before=mark(row.originalMark),after=mark(row.currentMark),moved=after!=='-'&&after!==before;
    const name=escapeHtml(row.name||'-'),id=String(row.studentId||'').trim();
    const subject=escapeHtml(phoneTitle(row.subject||'-')),asking=ask==='annul|'+key;
    return '<li class="adRow'+(ok?' is-passed':'')+(asking?' is-ask':'')+'">'+faceHtml(row)+
      '<div class="adWho">'+(id?'<button type="button" data-open-student="'+escapeHtml(id)+'" title="Open student record">'+name+'</button>':'<strong>'+name+'</strong>')+'<em>'+escapeHtml(id||'-')+'</em></div>'+
      '<div class="adWhat"><strong>'+subject+'</strong><em>SOA for '+escapeHtml(row.soaSemester||'-')+(semester==='ALL'?', applied in '+escapeHtml(row.submittedSemester||'-'):'')+'</em></div>'+
      '<div class="adMark"><strong>'+(moved?before+' <i>to</i> '+after:before)+'</strong><em>'+(ok?'Passed':'Waiting')+'</em></div>'+
      '<div class="adDo">'+(ok?'':annulling.has(key)?'<span>Annulling…</span>':asking?'':button('annul','Annul','thin',' data-key="'+escapeHtml(key)+'" aria-label="Annul the SOA request of '+name+' for '+subject+'"'))+'</div>'+
      (asking?askHtml('Annul this request? The student will have to apply again.','Yes, Annul','red'):'')+'</li>';
  }
  function requestsListHtml(){
    if(!recap)return recapError?failHtml(recapError):waitHtml(5);
    const rows=shownRows(),top=noteHtml('requests')+(recapError?failHtml(recapError):'');
    if(rows.length)return top+'<ol class="adRows">'+rows.map(rowHtml).join('')+'</ol>';
    return top+'<p class="adEmpty">'+(query?'Nothing matches “'+escapeHtml(query)+'”.':tab==='passed'?'No request has passed yet.':tab==='waiting'?'No request is waiting.':'Nobody has applied for SOA in this semester.')+'</p>';
  }

  /* ---------- drawing ---------- */
  function put(id,html){
    const element=$(id);
    if(!element||element.adHtml===html)return;
    const active=element.contains(document.activeElement)?document.activeElement:null;
    const back=active?[active.dataset.ad||'',active.dataset.key||'',active.dataset.adField||'']:null;
    element.adHtml=html;
    element.innerHTML=html;
    if(id==='adRequestsHead'){const find=element.querySelector('.adFind');if(find)find.value=query}
    if(id==='adRequestsList')bindGradImages(element);
    if(!back)return;
    const all=Array.from(element.querySelectorAll('[data-ad],[data-ad-field]'));
    const next=element.querySelector('.adAsk button')||all.find(item=>(item.dataset.ad||'')===back[0]&&(item.dataset.key||'')===back[1]&&(item.dataset.adField||'')===back[2])||all[0];
    if(next)next.focus({preventScroll:true});
  }
  function isShown(){
    const modal=$('adminModal');
    return P.isAdmin()&&modal&&!modal.classList.contains('hidden');
  }
  function draw(){
    drawBar();
    if(!isShown())return;
    const offline=P.getStorageMode()!=='GLOBAL REMOTE MODE'&&settingsAt>0,warn=$('adWarn'),changed=formatAdminTimestamp(P.getSettings().updatedAt);
    warn.hidden=!offline;
    warn.textContent=!offline?'':P.getStorageMode()==='LOCAL TEST MODE'?'No server is set up, so changes stay in this browser only.':'The server cannot be reached. What you see may be out of date, and changes cannot be saved until it answers.';
    text('adminModalSubtitle',changed?'Records last changed '+changed:'');
    const refreshButton=$('adRefresh');
    refreshButton.disabled=Boolean(loading);
    refreshButton.textContent=loading?'Refreshing…':'Refresh';
    put('adRecords',recordsHtml());
    put('adAccess',accessHtml());
    put('adRequestsHead',requestsHeadHtml());
    put('adRequestsList',requestsListHtml());
    AdminMore.draw();
  }

  /* one sentence for the home page and the phone's Account screen */
  function summary(){
    if(!P.isAdmin())return '';
    const item=newest(),state=SOAAccessControl.getState(),parts=[];
    if(item)parts.push(escapeHtml(labelOf(numberOf(item)))+(visible(numberOf(item))?' is visible to students.':' is still hidden from students.'));
    if(state.loaded){
      const waiting=recap?(recap.rows||[]).filter(row=>!passed(row)&&normalizeAdminSOASemester(row.submittedSemester)===currentSemester()).length:0;
      parts.push('SOA is '+(state.enabled?'open':'closed')+(waiting?', '+count(waiting,'request')+' waiting.':'.'));
    }
    return parts.join(' ');
  }
  function drawBar(){
    const panel=$('adminHomePanel'),words=summary();
    if(panel&&!panel.classList.contains('hidden'))$('adminHomeText').innerHTML=words||'Checking the latest settings…';
    if(P.isAdmin())PhoneApp.renderAccount();
  }

  /* ---------- reading ---------- */
  async function readSettings(){await P.reload();settingsAt=Date.now()}
  async function readSemesters(force){
    try{
      await Promise.all([readSettings(),GakuseiDataService.getDetectedAcademicSheets(Boolean(force))]);
      catalog=(await P.getCatalog(false)).slice().sort((a,b)=>numberOf(b)-numberOf(a));
      catalogError=catalog.length?'':'No A.R. semester was found in the Google Sheet.';
    }catch(error){
      if(!catalog)catalogError='The semesters could not be read from Google Sheets.';
      else say('records','The semesters could not be refreshed.',true);
    }
    draw();
  }
  async function readAccess(){
    try{await SOAAccessControl.refresh(true);accessError=''}
    catch(error){accessError='SOA status could not be loaded. '+reason(error)}
    draw();
  }
  async function readRecap(){
    try{recap=await AdminSOAApplications.getRecap();recapError=''}
    catch(error){recapError='The requests could not be loaded. '+reason(error)}
    draw();
  }
  function refresh(force){
    if(!P.isAdmin())return Promise.resolve();
    if(isShown()&&force==='all')AdminMore.refresh();
    if(!loading){
      loading=Promise.all([readSemesters(Boolean(force)),readAccess(),readRecap(),GakuseiRoster.load().then(draw)]).finally(()=>{loading=null;draw()});
      draw();
    }
    return loading;
  }
  /* the home page only needs the newest semester */
  async function refreshBar(){
    drawBar();
    if(catalog||loading||!P.isAdmin())return;
    try{
      await P.ready();
      await GakuseiDataService.getDetectedAcademicSheets(false);
      catalog=(await P.getCatalog(false)).slice().sort((a,b)=>numberOf(b)-numberOf(a));
    }catch(error){}
    drawBar();
  }

  /* ---------- changing what students can see ---------- */
  function setVisible(changes,wait){
    changes.forEach((value,number)=>{if(visible(number)===value&&!saving)want.delete(number);else want.set(number,value)});
    say('records','');
    clearTimeout(timer);
    timer=setTimeout(save,wait||0);
    draw();
  }
  async function save(){
    if(saving||!want.size)return;
    saving=true;
    while(want.size){
      const batch=new Map(want);
      try{
        /* start from what is on the server now, so nobody else's change is undone */
        if(P.getStorageMode()==='OFFLINE FALLBACK'||Date.now()-settingsAt>FRESH_MS)await readSettings();
        if(P.getStorageMode()==='OFFLINE FALLBACK')throw new Error('The server cannot be reached.');
        const map=Object.assign({},P.getSettings().semesters);
        catalog.forEach(item=>{map[String(numberOf(item))]=visible(numberOf(item))});
        batch.forEach((value,number)=>{map[String(number)]=value});
        await P.save(map);
        settingsAt=Date.now();
        batch.forEach((value,number)=>{if(want.get(number)===value)want.delete(number)});
        const [[number,value]]=batch;
        say('records',batch.size===1?labelOf(number)+(value?' is now visible to students.':' is now hidden from students.'):batch.size+' semesters were updated.');
        if(currentStudentId)fetchStudent(currentStudentId,true);
      }catch(error){
        want.clear();
        say('records','Nothing was changed. '+reason(error),true);
      }
      draw();
    }
    saving=false;
    draw();
  }

  async function switchAccess(){
    const next=!SOAAccessControl.getState().enabled;
    accessBusy=next?'Opening…':'Closing…';
    say('access','');
    draw();
    try{
      await SOAAccessControl.setEnabled(next);
      say('access',next?'SOA is now open.':'SOA is now closed.');
      syncStudentAuthUi();
      if(currentStudentId&&StudentPortalAuth.matchesStudent(currentStudentId))fetchStudent(currentStudentId,true);
    }catch(error){
      say('access','Nothing was changed. '+reason(error),true);
    }
    accessBusy='';
    draw();
  }

  async function annul(key){
    const row=(recap&&recap.rows||[]).find(entry=>keyOf(entry)===key);
    if(!row||passed(row)||annulling.has(key))return;
    annulling.add(key);
    say('requests','');
    draw();
    try{
      await AdminSOAApplications.annul(row);
      recap.rows=recap.rows.filter(entry=>keyOf(entry)!==key);
      say('requests','The request of '+(row.name||row.studentId)+' for '+phoneTitle(row.subject||'-')+' was annulled.');
      if(StudentPortalAuth.isAuthenticated()&&StudentPortalAuth.matchesStudent(row.studentId)){
        StudentPortalAuth.unmarkSubmitted(row.soaSemester,row.subject);
        try{await StudentPortalAuth.refreshApplications(true)}catch(error){}
        if(currentStudentId&&StudentPortalAuth.matchesStudent(currentStudentId))fetchStudent(currentStudentId,true);
      }
      annulling.delete(key);
      draw();
      await readRecap();
    }catch(error){
      annulling.delete(key);
      say('requests','The request was not annulled. '+reason(error),true);
      draw();
    }
  }

  /* ---------- taps ---------- */
  function press(event){
    const element=event.target.closest('[data-ad]');
    if(!element||element.disabled||!P.isAdmin())return;
    const action=element.dataset.ad,key=element.dataset.key||'',was=ask;
    if(action!=='tab')ask='';
    if(action==='refresh')refresh(true);
    else if(action==='older')older=!older;
    else if(action==='tab')tab=key;
    else if(action==='one'){const number=Number(key);setVisible(new Map([[number,!wished(number)]]),SETTLE_MS)}
    else if(action==='annul')ask='annul|'+key;
    else if(['newest','access','showall','hideall'].includes(action))ask=action;
    else if(action==='yes'){
      if(was==='newest'){const number=numberOf(newest());setVisible(new Map([[number,!visible(number)]]))}
      else if(was==='access')switchAccess();
      else if(was==='showall'||was==='hideall')setVisible(new Map(catalog.slice(1).map(item=>[numberOf(item),was==='showall'])));
      else if(was.startsWith('annul|'))annul(was.slice(6));
    }
    draw();
  }
  function bind(){
    const view=$('adminControlView');
    if(!view||view.adBound)return;
    view.adBound=true;
    view.addEventListener('click',press);
    view.addEventListener('change',event=>{
      if(event.target.dataset.adField!=='semester')return;
      semester=event.target.value;ask='';say('requests','');draw();
    });
    view.addEventListener('input',event=>{
      if(event.target.dataset.adField!=='query')return;
      query=event.target.value;ask='';
      put('adRequestsList',requestsListHtml());
    });
  }

  function open(){
    bind();
    ask='';older=false;query='';tab='all';semester='CURRENT';
    Object.keys(notes).forEach(key=>{notes[key]=null});
    AdminMore.open($('adminControlView'));
    draw();
    return refresh(true);
  }
  /* after logging out nothing of the last session stays on the page */
  function clear(){
    clearTimeout(timer);
    want.clear();annulling.clear();
    AdminMore.clear();
    recap=null;recapError='';accessError='';ask='';
    ['adRecords','adAccess','adRequestsHead','adRequestsList'].forEach(id=>{const element=$(id);if(element){element.innerHTML='';element.adHtml=null}});
  }

  return{open,draw,refresh,refreshBar,clear,summary};
})();

/* SOAAccessControl calls this whenever the open/closed state was read */
function syncAdminSOAAccessUi(){AdminDesk.draw()}

function syncAdminHomePanel(){
  updateAdminAccessButton();
  const panel=$('adminHomePanel');
  if(!panel)return;
  /* phones have it on the Account screen */
  const show=AcademicPublicationControl.isAdmin()&&document.body.classList.contains('front-mode')&&!PhoneApp.isPhone();
  panel.classList.toggle('hidden',!show);
  const name=AcademicPublicationControl.isDeveloper()?'Developer':'Admin';
  panel.querySelector('h2').textContent=name;
  panel.querySelector('.adBtn.is-gold').textContent='Open '+name;
  if(AcademicPublicationControl.isAdmin())AdminDesk.refreshBar();
}

function openAdminPanel(){
  const modal=$('adminModal');
  if(!modal)return;
  modal.classList.remove('hidden');
  document.body.classList.add('admin-modal-open');
  updateAdminAccessButton();
  if(AcademicPublicationControl.isAdmin()){showAdminControlView();return}

  setAdminView(false);
  text('adminLoginMessage','');
  const input=$('adminPasswordInput');
  resetPasswordVisibility('adminPasswordInput');
  if(input){input.value='';setTimeout(()=>input.focus(),60)}
}

function closeAdminPanel(){
  const modal=$('adminModal');
  if(modal)modal.classList.add('hidden');
  document.body.classList.remove('admin-modal-open');
}

function setAdminView(signedIn){
  $('adminModal').classList.toggle('is-login',!signedIn);
  $('adminLoginView').classList.toggle('hidden',signedIn);
  $('adminControlView').classList.toggle('hidden',!signedIn);
  if(signedIn)text('adminModalTitle',AcademicPublicationControl.isDeveloper()?'Developer':'Admin');
  else setAdminRole('admin');
}

async function adminLogin(event){
  if(event)event.preventDefault();
  const input=$('adminPasswordInput');
  const button=$('adminLoginButton');
  const message=$('adminLoginMessage');
  const password=input?input.value:'';
  const developer=adminLoginRole==='developer';
  if(developer&&!/^\d{8}$/.test(password)){if(message)message.textContent='Enter all 8 digits of the PIN.';return false}
  if(!password){if(message)message.textContent='Enter the administrator password.';return false}
  if(button){button.disabled=true;button.textContent='CHECKING…'}
  try{
    await (developer?AcademicPublicationControl.developerLogin(password):AcademicPublicationControl.login(password));
    if(message)message.textContent='';
    if(input)input.value='';
    showAdminControlView();
    syncAdminHomePanel();
  }catch(error){
    if(message)message.textContent=error.message||'Administrator login failed.';
  }finally{
    if(button){button.disabled=false;button.textContent='LOGIN'}
  }
  return false;
}

function adminLogout(){
  const developer=AcademicPublicationControl.isDeveloper();
  AcademicPublicationControl.logout();
  AdminDesk.clear();
  updateAdminAccessButton();
  closeAdminPanel();
  const panel=$('adminHomePanel');
  if(panel)panel.classList.add('hidden');
  setStatus(developer?'Developer session ended.':'Administrator session ended.');
}

function showAdminControlView(){
  if(!AcademicPublicationControl.isAdmin())return;
  setAdminView(true);
  return AdminDesk.open();
}

/* V158 — background tabs stop polling; returning to the tab triggers one catch-up refresh. */
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)return;
  try{
    if(currentStudentId){
      if(refreshTimer){SOAAccessControl.refresh(true).catch(()=>null).finally(()=>{if(currentStudentId)fetchStudent(currentStudentId,true)})}
    }else if(gpRankingTimer){loadCurrentGpRanking(true)}
  }catch(error){}
});

function startRefresh(){
  if(refreshTimer)clearInterval(refreshTimer);
  refreshTimer=setInterval(()=>{
    if(document.hidden)return;
    /*
     * V133 — SOA OPEN/CLOSE was already stored globally by Code.gs.
     * Re-read that global state before the existing silent student refresh so
     * eligible buttons follow Admin changes on other devices without reload.
     * Backend submitSOA still performs its own authoritative gate check.
     */
    SOAAccessControl.refresh(true)
      .catch(()=>null)
      .finally(()=>{if(currentStudentId)fetchStudent(currentStudentId,true)});
  },AUTO_REFRESH_MS);
}function escapeHtml(value){return String(value==null?'':value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;')}function chunk(items,size){const out=[];for(let i=0;i<items.length;i+=size)out.push(items.slice(i,i+size));return out}function safeName(value){return String(value||'REPORT').replace(/[\\/:*?"<>|]+/g,'-').replace(/\s+/g,'_')}


/* =====================================================================
   V111 — STUDENT AUTH MODAL EVENT WIRING
   Kept separate from the legacy load handler to avoid changing existing
   initialization order for database, swipe, ranking, admin, and documents.
   ===================================================================== */
window.addEventListener('load',()=>{
  if(RecordLink.active)return;
  const modal=$('studentLoginModal');
  if(modal){
    modal.addEventListener('click',event=>{
      if(event.target===modal)closeStudentLoginModal();
    });
  }
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'&&modal&&!modal.classList.contains('hidden'))closeStudentLoginModal();
  });
  Promise.allSettled([
    StudentPortalAuth.restore(),
    SOAAccessControl.refresh(true)
  ]).then(()=>{
    syncStudentAuthUi();
    if(currentStudentId&&StudentPortalAuth.matchesStudent(currentStudentId))fetchStudent(currentStudentId,true);
  }).catch(()=>syncStudentAuthUi());
});
