import "dotenv/config";
import fs, { stat } from "node:fs";
import {
  Client,
  Events,
  GatewayIntentBits,
  EmbedBuilder,
  ActivityType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ChannelType,
  PermissionFlagsBits,
  MessageFlags,
  AttachmentBuilder,
  LabelBuilder,
  ModalBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { generateNocturneIntroCard } from "./introCard.js";

// izin dasar guild utk info server
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

const DATA_FILE = "./tracker-data.json";
let eventVoiceActive = false;

const LADY_CONFIG = {
  CATEGORY_ID: process.env.LADY_CATEGORY_ID,
  LADY_ROLE_ID: process.env.LADY_ROLE_ID,
  LADY_ROLE_REMOVE: process.env.LADY_ROLE_REMOVE_ID,
  VERIFIER_ROLE_ID: process.env.LADY_VERIFIER_ROLE_ID,
  LOG_CHANNEL_ID: process.env.LADY_LOG_CHANNEL_ID,
  MIN_ACCOUNT_DAYS: 0, // ubah ke 0 jika tidak ingin filter umur akun
};

// message create
const chatCount = new Map();
const inviteCount = new Map();
const inviteCache = new Map();
const voiceTime = new Map();
const voiceJoinTimes = new Map();
const eventVoiceTime = new Map();
const eventVoiceJoinTimes = new Map();

function loadData() {
  if (!fs.existsSync(DATA_FILE)) return;

  try {
    const raw = fs.readFileSync(DATA_FILE, "utf-8");
    const parsed = JSON.parse(raw);

    if (parsed.chatCount) {
      for (const [key, value] of Object.entries(parsed.chatCount)) {
        chatCount.set(key, value);
      }
    }
    if (parsed.inviteCount) {
      for (const [key, value] of Object.entries(parsed.inviteCount)) {
        inviteCount.set(key, value);
      }
    }
    if (parsed.voiceTime) {
      for (const [key, value] of Object.entries(parsed.voiceTime)) {
        voiceTime.set(key, value);
      }
    }
    if (parsed.eventVoiceTime) {
      for (const [key, value] of Object.entries(parsed.eventVoiceTime)) {
        eventVoiceTime.set(key, value);
      }
    }
    console.log("Data tracker berhasil dimuat dari tracker-data.json");
  } catch (error) {
    console.error("Gagal memuat data tracker: ", error);
  }
}

let isDirty = false;

function markDirty() {
  isDirty = true;
}

function saveData() {
  if (!isDirty) return;

  const dataToSave = {
    chatCount: Object.fromEntries(chatCount),
    inviteCount: Object.fromEntries(inviteCount),
    voiceTime: Object.fromEntries(voiceTime),
    eventVoiceTime: Object.fromEntries(eventVoiceTime),
  };

  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2), "utf-8");
    isDirty = false;
  } catch (error) {
    console.error("Gagal menyimpan data tracker: ", error);
  }
}
setInterval(saveData, 30000);

function isEligibleForEvent(state) {
  if (!state.channelId) return false;
  if (state.channelId === state.guild.afkChannelId) return false;
  if (
    state.selfMute ||
    state.selfDeaf ||
    state.serverMute ||
    state.serverDeaf
  ) {
    return false;
  }
  return true;
}

function flushAllEventVoiceSession() {
  const now = Date.now();
  for (const [key, joinTime] of eventVoiceJoinTimes.entries()) {
    const sessionSeconds = Math.floor((now - joinTime) / 1000);
    if (sessionSeconds > 0) {
      eventVoiceTime.set(key, (eventVoiceTime.get(key) ?? 0) + sessionSeconds);
      markDirty();
    }
  }
  eventVoiceJoinTimes.clear();
}

function formatDuration(totalSeconds) {
  const jam = Math.floor(totalSeconds / 3600);
  const menit = Math.floor((totalSeconds % 3600) / 60);
  const detik = Math.floor(totalSeconds / 60);

  if (jam > 0) return `${jam}j ${menit}m ${detik}d`;
  if (menit > 0) return `${menit}m ${detik}d`;
  return `${detik}d`;
}

loadData();

const INTRO_STATE_PATH = new URL("./intro-state.json", import.meta.url);

function loadIntroState() {
  try {
    if (!fs.existsSync(INTRO_STATE_PATH)) {
      return { channelId: null, messageId: null };
    }
    return JSON.parse(fs.readFileSync(INTRO_STATE_PATH, "utf8"));
  } catch {
    return { channelId: null, messageId: null };
  }
}

function saveIntroState(state) {
  try {
    fs.writeFileSync(INTRO_STATE_PATH, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error("[IntroState Save Error]", err);
  }
}

let introState = loadIntroState();

function buildIntroButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("intro_open_modal")
      .setLabel("✦ Introduce Yourself")
      .setStyle(ButtonStyle.Secondary),
  );
}

// Hapus tombol dari pesan sebelumnya tanpa menghapus isi kartunya
async function moveIntroButtonTo(channel, newMessageId) {
  const prevChannelId = introState.channelId;
  const prevMessageId = introState.messageId;

  introState = { channelId: channel.id, messageId: newMessageId };
  saveIntroState(introState);

  if (
    prevMessageId &&
    prevMessageId !== newMessageId &&
    prevChannelId === channel.id
  ) {
    try {
      const prevMsg = await channel.messages.fetch(prevMessageId);
      await prevMsg.edit({ components: [] });
    } catch {
      // Aman diabaikan kalau pesan lama sudah dihapus manual
    }
  }
}

// invite tracker
async function cacheInvites(guild) {
  const invites = await guild.invites.fetch().catch(() => null);
  if (!invites) return;

  const codeUses = new Map();
  invites.forEach((inv) => codeUses.set(inv.code, inv.uses ?? 0));
  inviteCache.set(guild.id, codeUses);
}

// lady-verify
async function handleLadyButton(interaction) {
  const { customId, guild, member, user, channel } = interaction;
  if (!guild || !channel) return;

  // 1. Member klik "Verify Lady" -> langsung bikin private channel
  if (customId === "lady_open") {
    if (
      !LADY_CONFIG.CATEGORY_ID ||
      !LADY_CONFIG.VERIFIER_ROLE_ID ||
      !LADY_CONFIG.LADY_ROLE_ID
    ) {
      return interaction.reply({
        content: "Konfigurasi ID Lady Verification di `.env` belum lengkap.",
        flags: MessageFlags.Ephemeral,
      });
    }

    if (member.roles.cache.has(LADY_CONFIG.LADY_ROLE_ID)) {
      return interaction.reply({
        content: "Kamu sudah memiliki role Lady.",
        flags: MessageFlags.Ephemeral,
      });
    }

    const accountAgeDays =
      (Date.now() - user.createdTimestamp) / (1000 * 60 * 60 * 24);
    if (
      LADY_CONFIG.MIN_ACCOUNT_DAYS > 0 &&
      accountAgeDays < LADY_CONFIG.MIN_ACCOUNT_DAYS
    ) {
      return interaction.reply({
        content: `Umur akun Discord minimal **${LADY_CONFIG.MIN_ACCOUNT_DAYS} hari** untuk membuka verifikasi.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    const existing = guild.channels.cache.find(
      (c) =>
        c.parentId === LADY_CONFIG.CATEGORY_ID &&
        c.topic === `lady-verify:${user.id}`,
    );
    if (existing) {
      return interaction.reply({
        content: `Kamu masih punya ticket aktif di <#${existing.id}>.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const safeName =
      user.username
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "")
        .slice(0, 20) || user.id.slice(-6);

    let ticketChannel;
    try {
      ticketChannel = await guild.channels.create({
        name: `lady-${safeName}`,
        type: ChannelType.GuildText,
        parent: LADY_CONFIG.CATEGORY_ID,
        topic: `lady-verify:${user.id}`,
        permissionOverwrites: [
          {
            id: guild.id, // @everyone
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
          {
            id: LADY_CONFIG.VERIFIER_ROLE_ID,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
          {
            id: interaction.client.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
              PermissionFlagsBits.ManageChannels,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
        ],
      });
    } catch (err) {
      console.error("Gagal membuat channel verifikasi:", err);
      return interaction.editReply({
        content:
          "Gagal membuat private channel. Cek `LADY_CATEGORY_ID`, `LADY_VERIFIER_ROLE_ID`, dan izin **Manage Channels** bot.",
      });
    }

    const welcomeEmbed = new EmbedBuilder()
      .setColor(0x1a1625)
      .setTitle("Ticket Lady Verification — Voice Check")
      .setDescription(
        `Halo <@${user.id}>!\n\n` +
          `Tunggu <@&${LADY_CONFIG.VERIFIER_ROLE_ID}> mengonfirmasi jadwal atau membuka akses VC privat. ` +
          "Cukup ngobrol santai 5–10 detik untuk memastikan suara asli.",
      )
      .setFooter({ text: "NOCTURNE • Tidak direkam / zero transcript" });

    const controlRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("lady_approve")
        .setLabel("Approve")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("lady_close")
        .setLabel("Reject / Close")
        .setStyle(ButtonStyle.Danger),
    );

    await ticketChannel.send({
      content: `<@${user.id}> | <@&${LADY_CONFIG.VERIFIER_ROLE_ID}>`,
      embeds: [welcomeEmbed],
      components: [controlRow],
      allowedMentions: {
        users: [user.id],
        roles: [LADY_CONFIG.VERIFIER_ROLE_ID],
      },
    });

    return interaction.editReply({
      content: `Private channel verifikasi kamu sudah dibuat: <#${ticketChannel.id}>`,
    });
  }

  // Validasi bahwa tombol ditekan di dalam channel verifikasi
  const topic = channel.topic || "";
  if (!topic.startsWith("lady-verify:")) {
    return interaction.reply({
      content: "Channel ini bukan ticket Lady Verification.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const targetId = topic.slice("lady-verify:".length);
  const isVerifier = member.roles.cache.has(LADY_CONFIG.VERIFIER_ROLE_ID);

  // 2. Lady Verifier klik "Approve"
  if (customId === "lady_approve") {
    if (!isVerifier) {
      return interaction.reply({
        content: "Hanya **Lady Verifier** yang dapat menyetujui verifikasi.",
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferUpdate();

    const targetMember = await guild.members.fetch(targetId).catch(() => null);
    if (!targetMember) {
      return interaction.followUp({
        content:
          "Member sudah keluar dari server. Klik **Reject / Close** untuk menutup channel.",
        flags: MessageFlags.Ephemeral,
      });
    }

    try {
      await targetMember.roles.add(LADY_CONFIG.LADY_ROLE_ID);
    } catch (err) {
      console.error("Gagal memberi role Lady:", err);
      return interaction.followUp({
        content:
          "Gagal memberi role. Pastikan posisi role bot di atas role Lady & izin **Manage Roles** aktif.",
        flags: MessageFlags.Ephemeral,
      });
    }
    if (
      LADY_CONFIG.LADY_ROLE_REMOVE &&
      targetMember.roles.cache.has(LADY_CONFIG.LADY_ROLE_REMOVE)
    ) {
      try {
        await targetMember.roles.remove(LADY_CONFIG.LADY_ROLE_REMOVE);
      } catch (error) {
        console.error("Gagal menghapus role unverified:", err);
        await interaction
          .followUp({
            content:
              "Role Lady sudah berhasil ditambahkan, tapi role unverified gagal dihapus. Cek posisi role Bot atau hapus manual terlebih dahulu.",
            ephemeral: true,
          })
          .catch(() => {});
      }
    }

    await sendLadyAuditLog({
      guild,
      targetMember,
      verifier: user,
    });

    await interaction.editReply({ components: [] }).catch(() => {});

    await targetMember
      .send(
        "Selamat! Verifikasi **Lady** kamu di **NOCTURNE** sudah disetujui dan role telah diberikan.",
      )
      .catch(() => {});

    await channel.send(
      `Verifikasi disetujui oleh <@${user.id}>. Role telah diberikan kepada <@${targetId}>.\nChannel ini akan dihapus permanen dalam **5 detik**.`,
    );

    setTimeout(() => {
      channel.delete("Lady verification approved").catch((err) => {
        console.error("Gagal menghapus channel verifikasi:", err);
      });
    }, 5000);
    return;
  }

  // 3. Verifier atau pemilik ticket klik "Reject / Close"
  if (customId === "lady_close") {
    if (!isVerifier && user.id !== targetId) {
      return interaction.reply({
        content:
          "Hanya **Lady Verifier** atau pemilik ticket yang dapat menutup channel ini.",
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.update({ components: [] }).catch(() => {});
    await channel.send(
      `Ticket ditutup oleh <@${user.id}>. Channel ini akan dihapus permanen dalam **5 detik**.`,
    );

    setTimeout(() => {
      channel.delete("Lady verification closed").catch((err) => {
        console.error("Gagal menghapus channel verifikasi:", err);
      });
    }, 5000);
  }
}

async function handleIntroButton(interaction) {
  // PENTING: Jangan deferReply() sebelum showModal()!
  const modal = new ModalBuilder()
    .setCustomId("intro_submit_modal")
    .setTitle("Introduce Yourself"); // Maks 45 karakter

  // 1 komponen TextDisplay + 4 LabelBuilder = 5 komponen (pas batas Discord Modal)
  const introHeader = new TextDisplayBuilder().setContent(
    "New here? Tell us a little about yourself.\n" +
      "-# *Share as much or as little as you're comfortable with. Welcome to Nocturne. ✦*",
  );

  // Catatan: Saat dibungkus LabelBuilder, jangan pakai .setLabel() di TextInputBuilder
  const nameLabel = new LabelBuilder()
    .setLabel("Name / Nickname")
    .setDescription("How should we call you?")
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId("intro_name")
        .setStyle(TextInputStyle.Short)
        .setPlaceholder("e.g. Hikaru / Kagetsu")
        .setMaxLength(32)
        .setRequired(true),
    );

  const ageLabel = new LabelBuilder()
    .setLabel("Age (Optional)")
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId("intro_age")
        .setStyle(TextInputStyle.Short)
        .setPlaceholder("e.g. 20 (leave blank to hide)")
        .setMaxLength(16)
        .setRequired(false),
    );

  const locationLabel = new LabelBuilder()
    .setLabel("Where are you from? (Optional)")
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId("intro_location")
        .setStyle(TextInputStyle.Short)
        .setPlaceholder("e.g. Semarang, ID (leave blank to hide)")
        .setMaxLength(32)
        .setRequired(false),
    );

  const aboutLabel = new LabelBuilder()
    .setLabel("Something about you")
    .setDescription("Hobbies, favorite games, anime, or a short vibe check.")
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId("intro_about")
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder("Write a little about yourself...")
        .setMaxLength(260)
        .setRequired(true),
    );

  modal.addTextDisplayComponents(introHeader);
  modal.addLabelComponents(nameLabel, ageLabel, locationLabel, aboutLabel);

  await interaction.showModal(modal);
}

// handle intro modal
async function handleIntroModal(interaction) {
  // Wajib defer di awal karena proses fetch avatar + render PNG bisa > 3 detik
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const name = interaction.fields.getTextInputValue("intro_name").trim();
    const age = interaction.fields.getTextInputValue("intro_age").trim();
    const location = interaction.fields
      .getTextInputValue("intro_location")
      .trim();
    const about = interaction.fields.getTextInputValue("intro_about").trim();

    const outputChannelId = process.env.INTRO_CHANNEL_ID;
    const outputChannel =
      await interaction.client.channels.fetch(outputChannelId);

    if (!outputChannel || !outputChannel.isTextBased()) {
      return interaction.editReply({
        content:
          "Channel tujuan intro card tidak ditemukan atau bukan text channel.",
      });
    }

    const avatarUrl = interaction.user.displayAvatarURL({
      extension: "png",
      size: 256,
    });

    const cardBuffer = await generateNocturneIntroCard({
      name,
      username: interaction.user.username,
      avatarUrl,
      age,
      location,
      about,
    });

    const attachment = new AttachmentBuilder(cardBuffer, {
      name: `nocturne-intro-${interaction.user.id}.png`,
    });

    await outputChannel.send({
      content: `> *Welcome to Nocturne, ${interaction.user}. ✦*`,
      files: [attachment],
    });

    await interaction.editReply({
      content: `Kartu pengenal kamu sudah dikirim ke <#${outputChannelId}>. ✦`,
    });
  } catch (err) {
    console.error("[IntroModal Error]", err);
    await interaction.editReply({
      content:
        "Gagal membuat kartu intro. Coba lagi sebentar atau hubungi staff.",
    });
  }
}

// ===== Config Panel Custom Profile =====
const PROFILE_COOLDOWN_MS = 10 * 60 * 1000; // 10 menit per server
const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB biar aman di RAM Wispbyte
const UPLOAD_TIMEOUT_MS = 60_000; // 60 detik batas kirim gambar
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/gif"]);
const FIELD_LABELS = {
  nick: "nama",
  bio: "bio",
  avatar: "avatar",
  banner: "banner",
};

const profileCooldowns = new Map(); // guildId -> timestamp update terakhir
const activeUploadCollectors = new Set(); // guildId:userId yang lagi nunggu upload

function cekCooldownProfil(guildId) {
  const lastUsed = profileCooldowns.get(guildId) ?? 0;
  if (Date.now() - lastUsed < PROFILE_COOLDOWN_MS) {
    const readyUnix = Math.floor((lastUsed + PROFILE_COOLDOWN_MS) / 1000);
    return `Tunggu cooldown dulu biar nggak kena rate limit Discord. Bisa dipakai lagi <t:${readyUnix}:R>.`;
  }
  return null;
}

function deteksiMimeGambar(attachment) {
  const rawMime = attachment.contentType?.split(";")[0].trim().toLowerCase();
  if (rawMime) {
    return ALLOWED_MIME_TYPES.has(rawMime) ? rawMime : null;
  }

  const namaFile = (attachment.name || "").toLowerCase();
  if (namaFile.endsWith(".png")) return "image/png";
  if (namaFile.endsWith(".jpg") || namaFile.endsWith(".jpeg"))
    return "image/jpeg";
  if (namaFile.endsWith(".gif")) return "image/gif";

  return null;
}

async function attachmentKeDataURI(attachment, label) {
  const mime = deteksiMimeGambar(attachment);
  if (!mime) {
    throw new Error(`Format ${label} harus PNG, JPG, atau GIF.`);
  }

  if (attachment.size > MAX_IMAGE_BYTES) {
    throw new Error(`Ukuran ${label} kegedean. Maksimal 8 MB ya.`);
  }

  const res = await fetch(attachment.url, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(
      `Gagal ngunduh ${label} dari Discord (HTTP ${res.status}).`,
    );
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error(`Ukuran ${label} kegedean. Maksimal 8 MB ya.`);
  }

  return `data:${mime};base64,${buffer.toString("base64")}`;
}

async function buildCustomProfilePanel(guild) {
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const lastUsed = profileCooldowns.get(guild.id) ?? 0;
  const readyUnix = Math.floor((lastUsed + PROFILE_COOLDOWN_MS) / 1000);
  const statusCooldown =
    Date.now() - lastUsed < PROFILE_COOLDOWN_MS
      ? `Tersedia <t:${readyUnix}:R>`
      : "Siap dipakai";

  const embed = new EmbedBuilder()
    .setColor(0x2b2d31)
    .setTitle("Panel Custom Profile HikaServe")
    .setDescription(
      "Pilih tombol di bawah buat ngubah tampilan HikaServe khusus di server ini. Perubahan nggak ngaruh ke server lain.",
    )
    .setThumbnail(botMember.displayAvatarURL({ size: 256 }))
    .addFields(
      {
        name: "Nickname saat ini",
        value: botMember.nickname || "Default (ngikut username bot)",
        inline: true,
      },
      {
        name: "Status cooldown",
        value: statusCooldown,
        inline: true,
      },
    )
    .setFooter({ text: "Khusus Administrator • Cooldown 10 menit per server" });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("cp_edit_text")
      .setLabel("Edit Nama & Bio")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("cp_edit_avatar")
      .setLabel("Edit Avatar")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("cp_edit_banner")
      .setLabel("Edit Banner")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("cp_reset")
      .setLabel("Reset Default")
      .setStyle(ButtonStyle.Danger),
  );

  return { embeds: [embed], components: [row] };
}

async function terapkanEditMe(guild, payloadInput, reason, isReset = false) {
  const payload = { ...payloadInput };
  const catatan = [];

  if ("nick" in payload) {
    const botMember = guild.members.me ?? (await guild.members.fetchMe());
    if (!botMember.permissions.has(PermissionFlagsBits.ChangeNickname)) {
      delete payload.nick;
      catatan.push(
        isReset
          ? "Nickname nggak ikut di-reset karena HikaServe nggak punya izin **Change Nickname**."
          : "Nickname dilewati karena HikaServe nggak punya izin **Change Nickname**.",
      );
    }
  }

  let bagianDiubah = Object.keys(payload).map((key) => FIELD_LABELS[key]);

  if (bagianDiubah.length === 0) {
    return catatan.join("\n") || "Nggak ada perubahan yang bisa diterapin.";
  }

  try {
    await guild.members.editMe({ ...payload, reason });
    profileCooldowns.set(guild.id, Date.now());
  } catch (err) {
    if (
      err?.code === 50013 &&
      "nick" in payload &&
      Object.keys(payload).length > 1
    ) {
      try {
        delete payload.nick;
        await guild.members.editMe({ ...payload, reason });
        profileCooldowns.set(guild.id, Date.now());
        bagianDiubah = Object.keys(payload).map((key) => FIELD_LABELS[key]);
        catatan.push(
          isReset
            ? "Nickname gagal di-reset karena izin ditolak Discord, tapi bagian lain tetap balik ke default."
            : "Nickname gagal diubah karena izin ditolak Discord, tapi bagian lain tetap berhasil.",
        );
      } catch (retryErr) {
        console.error("[custom-profile retry error]", retryErr);
        return "Gagal nerapin perubahan profil. Cek ulang izin bot, format gambar, atau coba bentar lagi.";
      }
    } else {
      console.error("[custom-profile error]", err);

      if (err?.status === 429) {
        profileCooldowns.set(guild.id, Date.now());
        return "Discord lagi ngebatesin perubahan profil. Coba lagi beberapa menit nanti ya.";
      }

      if (err?.code === 50013) {
        return "HikaServe nggak punya izin yang dibutuhin. Pastiin izin **Change Nickname** aktif.";
      }

      if (err?.code === 50035) {
        return "Data ditolak Discord. Cek ulang format/ukuran gambar atau panjang teks bio.";
      }

      return "Gagal ngubah profil karena error internal. Cek log konsol Wispbyte buat detailnya.";
    }
  }

  const kalimatUtama = isReset
    ? `Berhasil nge-reset **${bagianDiubah.join(", ")}** HikaServe ke tampilan default.`
    : `Berhasil ngubah **${bagianDiubah.join(", ")}** HikaServe di server ini.`;

  const hasil = [kalimatUtama];
  if (catatan.length > 0) {
    hasil.push("", ...catatan.map((teks) => `> ${teks}`));
  }

  return hasil.join("\n");
}

async function handleCustomProfileButton(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    return interaction.reply({
      content: "Panel ini cuma bisa dipakai di dalam server.",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({
      content: "Tombol ini khusus Administrator server ya.",
      flags: MessageFlags.Ephemeral,
    });
  }

  // Tombol batal reset nggak perlu kena cek cooldown
  if (interaction.customId === "cp_reset_cancel") {
    return interaction.update({
      content: "Reset dibatalkan. Profil HikaServe tetap kayak sebelumnya.",
      components: [],
    });
  }

  const pesanCooldown = cekCooldownProfil(interaction.guildId);
  if (pesanCooldown) {
    return interaction.reply({
      content: pesanCooldown,
      flags: MessageFlags.Ephemeral,
    });
  }

  // 1. Edit Nama & Bio (Modal)
  if (interaction.customId === "cp_edit_text") {
    const modal = new ModalBuilder()
      .setCustomId("cp_modal_text")
      .setTitle("Edit Nama & Bio HikaServe");

    const nickInput = new TextInputBuilder()
      .setCustomId("cp_input_nick")
      .setLabel("Nickname Baru (kosongin = skip)")
      .setStyle(TextInputStyle.Short)
      .setMaxLength(32)
      .setRequired(false)
      .setPlaceholder("Kosongin kalau nggak mau diubah");

    const bioInput = new TextInputBuilder()
      .setCustomId("cp_input_bio")
      .setLabel("Bio Baru (kosongin = skip)")
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(190)
      .setRequired(false)
      .setPlaceholder("Tulis bio baru, maks 190 karakter");

    modal.addComponents(
      new ActionRowBuilder().addComponents(nickInput),
      new ActionRowBuilder().addComponents(bioInput),
    );

    return interaction.showModal(modal);
  }

  // 2. Edit Avatar atau Banner (tunggu upload gambar di channel)
  if (
    interaction.customId === "cp_edit_avatar" ||
    interaction.customId === "cp_edit_banner"
  ) {
    const field =
      interaction.customId === "cp_edit_avatar" ? "avatar" : "banner";

    if (
      !interaction.channel ||
      typeof interaction.channel.awaitMessages !== "function"
    ) {
      return interaction.reply({
        content: "Channel ini nggak ngedukung upload gambar lewat pesan.",
        flags: MessageFlags.Ephemeral,
      });
    }

    const sessionKey = `${interaction.guildId}:${interaction.user.id}`;
    if (activeUploadCollectors.has(sessionKey)) {
      return interaction.reply({
        content:
          "Kamu lagi punya sesi upload aktif. Kirim gambarnya atau ketik `batal` dulu ya.",
        flags: MessageFlags.Ephemeral,
      });
    }

    activeUploadCollectors.add(sessionKey);

    try {
      await interaction.reply({
        content: `Kirim gambar **${field}** (PNG, JPG, atau GIF, maks 8 MB) di channel ini dalam **60 detik**. Ketik \`batal\` kalau nggak jadi.`,
        flags: MessageFlags.Ephemeral,
      });

      const filter = (msg) => {
        if (msg.author.id !== interaction.user.id) return false;
        if (msg.attachments.size > 0) return true;
        return msg.content.trim().toLowerCase() === "batal";
      };

      const collected = await interaction.channel.awaitMessages({
        filter,
        max: 1,
        time: UPLOAD_TIMEOUT_MS,
      });

      if (collected.size === 0) {
        return interaction.editReply(
          "Waktu habis, nggak ada gambar yang diterima.",
        );
      }

      const msg = collected.first();
      if (msg.attachments.size === 0) {
        return interaction.editReply(`Perubahan **${field}** dibatalkan.`);
      }

      await interaction.editReply(`Lagi memproses gambar **${field}**...`);

      const cooldownUlang = cekCooldownProfil(interaction.guildId);
      if (cooldownUlang) {
        return interaction.editReply(cooldownUlang);
      }

      const dataUri = await attachmentKeDataURI(msg.attachments.first(), field);
      // Hapus pesan gambar biar channel nggak kotor (diam aja kalau izin Manage Messages mati)
      msg.delete().catch(() => {});

      const reason = `Custom ${field} diubah oleh ${interaction.user.tag} (${interaction.user.id})`;
      const hasil = await terapkanEditMe(
        interaction.guild,
        { [field]: dataUri },
        reason,
        false,
      );

      return interaction.editReply(hasil);
    } catch (err) {
      return interaction.editReply(
        err.message || `Gagal ngolah file ${field}.`,
      );
    } finally {
      activeUploadCollectors.delete(sessionKey);
    }
  }

  // 3. Minta konfirmasi Reset Default
  if (interaction.customId === "cp_reset") {
    const confirmRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("cp_reset_confirm")
        .setLabel("Ya, Reset Sekarang")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId("cp_reset_cancel")
        .setLabel("Batal")
        .setStyle(ButtonStyle.Secondary),
    );

    return interaction.reply({
      content:
        "Yakin mau nge-reset **nama, bio, avatar, dan banner** HikaServe di server ini balik ke default?",
      components: [confirmRow],
      flags: MessageFlags.Ephemeral,
    });
  }

  // 4. Eksekusi Reset Default
  if (interaction.customId === "cp_reset_confirm") {
    await interaction.update({
      content: "Lagi nge-reset profil HikaServe...",
      components: [],
    });

    const reason = `Custom profile di-reset oleh ${interaction.user.tag} (${interaction.user.id})`;
    const hasil = await terapkanEditMe(
      interaction.guild,
      { nick: null, bio: null, avatar: null, banner: null },
      reason,
      true,
    );

    return interaction.editReply({
      content: hasil,
      components: [],
    });
  }
}

async function handleCustomProfileModal(interaction) {
  if (!interaction.inGuild() || !interaction.guild) {
    return interaction.reply({
      content: "Form ini cuma bisa dikirim di dalam server.",
      flags: MessageFlags.Ephemeral,
    });
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    return interaction.reply({
      content: "Form ini khusus Administrator server ya.",
      flags: MessageFlags.Ephemeral,
    });
  }

  const pesanCooldown = cekCooldownProfil(interaction.guildId);
  if (pesanCooldown) {
    return interaction.reply({
      content: pesanCooldown,
      flags: MessageFlags.Ephemeral,
    });
  }

  const nick = interaction.fields.getTextInputValue("cp_input_nick").trim();
  const bio = interaction.fields.getTextInputValue("cp_input_bio").trim();

  const payload = {};
  if (nick.length > 0) payload.nick = nick;
  if (bio.length > 0) payload.bio = bio;

  if (Object.keys(payload).length === 0) {
    return interaction.reply({
      content:
        "Isi minimal satu kolom (**Nickname** atau **Bio**) biar ada yang diubah.",
      flags: MessageFlags.Ephemeral,
    });
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const reason = `Custom teks profil diubah oleh ${interaction.user.tag} (${interaction.user.id})`;
  const hasil = await terapkanEditMe(interaction.guild, payload, reason, false);

  return interaction.editReply(hasil);
}

// lady logs
async function sendLadyAuditLog({ guild, targetMember, verifier }) {
  if (!LADY_CONFIG.LOG_CHANNEL_ID) return;

  const logChannel =
    guild.channels.cache.get(LADY_CONFIG.LOG_CHANNEL_ID) ??
    (await guild.channels.fetch(LADY_CONFIG.LOG_CHANNEL_ID).catch(() => null));

  if (!logChannel || !logChannel.isTextBased()) {
    console.warn(
      "[LADY LOG] Channel log tidak ditemukan atau bukan text channel.",
    );
    return;
  }

  const unixTime = Math.floor(Date.now() / 1000);

  const logEmbed = new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle("Audit Log — Lady Verification")
    .addFields(
      {
        name: "Member Terverifikasi",
        value: `<@${targetMember.id}> (\`${targetMember.user.username}\`)\nID: \`${targetMember.id}\``,
        inline: true,
      },
      {
        name: "Diverifikasi Oleh",
        value: `<@${verifier.id}> (\`${verifier.username}\`)\nID: \`${verifier.id}\``,
        inline: true,
      },
      {
        name: "Waktu",
        value: `<t:${unixTime}:F>\n(<t:${unixTime}:R>)`,
        inline: false,
      },
    )
    .setTimestamp();

  await logChannel
    .send({
      embeds: [logEmbed],
      allowedMentions: { parse: [] },
    })
    .catch((err) => {
      console.error("[LADY LOG] Gagal mengirim audit log:", err);
    });
}

// interaction create
client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton()) {
    if (interaction.customId === "intro_open_modal") {
      return handleIntroButton(interaction);
    }
    if (interaction.customId.startsWith("lady_")) {
      await handleLadyButton(interaction);
    }
    if (interaction.customId.startsWith("cp_")) {
      return handleCustomProfileButton(interaction);
    }
    return;
  }
  if (interaction.isModalSubmit()) {
    if (interaction.customId === "intro_submit_modal") {
      return handleIntroModal(interaction);
    }
    if (interaction.customId === "cp_modal_text") {
      return handleCustomProfileModal(interaction);
    }
    return;
  }

  if (!interaction.isChatInputCommand()) return;

  switch (interaction.commandName) {
    case "ping": {
      await interaction.deferReply();

      const sent = await interaction.editReply("Cihuyyy!");
      const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;

      await interaction.editReply(
        `Cihuyyy! Latency: ${roundtrip}ms | API Latency: ${Math.round(client.ws.ping)}ms`,
      );
      break;
    }

    case "userinfo": {
      await interaction.deferReply();

      // jika target tidak ditambahkan
      const targetUser =
        interaction.options.getUser("target") ?? interaction.user;
      // ambil data user di server
      const member = await interaction.guild.members
        .fetch(targetUser.id)
        .catch(() => null);

      const trackerKey = `${interaction.guild.id}-${targetUser.id}`;
      const totalChat = chatCount.get(trackerKey) ?? 0;
      const totalInvite = inviteCount.get(trackerKey) ?? 0;

      let totalVoiceSeconds = voiceTime.get(trackerKey) ?? 0;
      const activeJoin = voiceJoinTimes.get(trackerKey);
      if (activeJoin) {
        totalVoiceSeconds += Math.floor((Date.now() - activeJoin) / 1000);
      }

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`Informasi User: ${targetUser.username}`)
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true, size: 256 }))
        .addFields(
          {
            name: "Display Name",
            value: member?.displayName ?? targetUser.displayName,
            inline: true,
          },
          { name: "Username", value: targetUser.username, inline: true },
          { name: "User ID", value: targetUser.id, inline: true },
          { name: "Total Chat", value: `${totalChat} pesan`, inline: true },
          {
            name: "Total Invite",
            value: `${totalInvite} member`,
            inline: true,
          },
          {
            name: "Total Voice",
            value: formatDuration(totalVoiceSeconds),
            inline: true,
          },
          {
            name: "Akun Dibuat",
            value: `<t:${Math.floor(targetUser.createdTimestamp / 1000)}:R>`,
            inline: true,
          },
          {
            name: "Bergabung ke Server",
            value: member
              ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>`
              : "Tidak berada di server ini",
            inline: true,
          },
          {
            name: "Role Tertinggi di Server",
            value: member
              ? `${member.roles.highest}`
              : "Tidak berada di server ini",
            inline: false,
          },
        )
        .setTimestamp()
        .setFooter({ text: `Diminta oleh ${interaction.user.username}` });

      await interaction.editReply({
        embeds: [embed],
      });
      break;
    }

    case "serverinfo": {
      const { guild } = interaction;

      if (!guild) {
        return await interaction.reply({
          content: "Command ini hanya bisa digunakan di Server.",
          ephemeral: true,
        });
      }

      await interaction.deferReply();
      const owner = await guild.fetchOwner();

      const embed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle(`Informasi Server: ${guild.name}`)
        .setThumbnail(guild.iconURL({ dynamic: true, size: 256 }))
        .addFields(
          { name: "Server ID", value: guild.id, inline: true },
          { name: "Pemilik (Owner)", value: owner.user.tag, inline: true },
          {
            name: "Jumlah Member",
            value: `${guild.memberCount}`,
            inline: true,
          },
          {
            name: "Jumlah Channel",
            value: `${guild.channels.cache.size}`,
            inline: true,
          },
          {
            name: "Jumlah Role",
            value: `${guild.roles.cache.size}`,
            inline: true,
          },
          {
            name: "Boost Level",
            value: `Level ${guild.premiumTier} | ${guild.premiumSubscriptionCount ?? 0} Boost`,
            inline: true,
          },
          {
            name: "Server Dibuat",
            value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:D> (<t:${Math.floor(guild.createdTimestamp / 1000)}:R>)`,
            inline: false,
          },
        )
        .setTimestamp()
        .setFooter({ text: `Diminta oleh ${interaction.user.username}` });

      await interaction.editReply({ embeds: [embed] });
      break;
    }

    case "leaderboard": {
      await interaction.deferReply();

      const kategori = interaction.options.getString("kategori");
      const guildPrefix = `${interaction.guild.id}-`;

      let sourceMap;
      let judul;
      let formatNilai;

      if (kategori === "chat") {
        sourceMap = chatCount;
        judul = "💬 Leaderboard Top Chat";
        formatNilai = (val) => `${val} pesan`;
      } else if (kategori === "invite") {
        sourceMap = inviteCount;
        judul = "📩 Leaderboard Top Invite";
        formatNilai = (val) => `${val} member`;
      } else if (kategori === "event_voice") {
        sourceMap = new Map(eventVoiceTime);
        for (const [key, joinTime] of eventVoiceJoinTimes.entries()) {
          if (key.startsWith(guildPrefix)) {
            const activeSeconds = Math.floor((Date.now() - joinTime) / 1000);
            sourceMap.set(key, (sourceMap.get(key) ?? 0) + activeSeconds);
          }
        }
        judul = "🗓️ Leaderboard Voice Event";
        formatNilai = (val) => formatDuration(val);
      } else {
        sourceMap = new Map(voiceTime);
        for (const [key, joinTime] of voiceJoinTimes.entries()) {
          if (key.startsWith(guildPrefix)) {
            const activeSeconds = Math.floor((Date.now() - joinTime) / 1000);
            sourceMap.set(key, (sourceMap.get(key) ?? 0) + activeSeconds);
          }
        }
        judul = "🎙️ Leaderboard Top Voice";
        formatNilai = (val) => formatDuration(val);
      }

      const sortedList = [...sourceMap.entries()]
        .filter(([key]) => key.startsWith(guildPrefix))
        .map(([key, value]) => ({
          userId: key.slice(guildPrefix.length),
          value,
        }))
        .filter((item) => item.value > 0)
        .sort((a, b) => b.value - a.value);

      if (sortedList.length === 0) {
        return await interaction.editReply(
          "Belum ada data untuk kategori ini.",
        );
      }

      const itemsPerPage = 10;
      const totalPages = Math.ceil(sortedList.length / itemsPerPage);
      let currentPage = 0;

      const userIndex = sortedList.findIndex(
        (item) => item.userId === interaction.user.id,
      );

      const userRankText =
        userIndex !== -1
          ? `Peringkat kamu: #${userIndex + 1} dari ${sortedList.length}`
          : "Kamu belum masuk peringkat";

      const buildEmbed = (page) => {
        const start = page * itemsPerPage;
        const pageItems = sortedList.slice(start, start + itemsPerPage);
        const medali = ["🥇", "🥈", "🥉"];

        const deskripsi = pageItems
          .map((item, idx) => {
            const globalRank = start + idx;
            const rankLabel = medali[globalRank] ?? `**#${globalRank + 1}**`;
            return `${rankLabel} <@${item.userId}> — ${formatNilai(item.value)}`;
          })
          .join("\n");

        return new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(judul)
          .setDescription(deskripsi)
          .setFooter({
            text: `Halaman ${page + 1}/${totalPages} • ${userRankText}`,
            iconURL: interaction.user.displayAvatarURL({ dynamic: true }),
          })
          .setTimestamp();
      };

      const buildButtons = (page) => {
        return new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("lb_prev")
            .setLabel("Sebelumnya")
            .setEmoji("⬅️")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page === 0),
          new ButtonBuilder()
            .setCustomId("lb_next")
            .setLabel("Berikutnya")
            .setEmoji("➡️")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages - 1),
        );
      };

      const message = await interaction.editReply({
        embeds: [buildEmbed(currentPage)],
        components: totalPages > 1 ? [buildButtons(currentPage)] : [],
      });

      if (totalPages <= 1) break;

      const collector = message.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 60_000,
      });

      collector.on("collect", async (btnInteraction) => {
        if (btnInteraction.user.id !== interaction.user.id) {
          return await interaction.reply({
            content:
              "Hanya pengirim perintah yang bisa mengganti halaman leaderboard ini",
            ephemeral: true,
          });
        }
        if (btnInteraction.customId === "lb_prev" && currentPage > 0) {
          currentPage--;
        } else if (
          btnInteraction.customId === "lb_next" &&
          currentPage < totalPages - 1
        ) {
          currentPage++;
        }

        await btnInteraction.update({
          embeds: [buildEmbed(currentPage)],
          components: [buildButtons(currentPage)],
        });
      });

      collector.on("end", async () => {
        const disabledRow = new ActionRowBuilder().addComponents(
          buildButtons(currentPage).components.map((btn) =>
            ButtonBuilder.from(btn).setDisabled(true),
          ),
        );
        await interaction
          .editReply({ components: [disabledRow] })
          .catch(() => null);
      });
      break;
    }

    case "eventvoice": {
      const aksi = interaction.options.getString("aksi");

      if (aksi === "on") {
        if (eventVoiceActive) {
          return await interaction.reply({
            content: "Timer event sudah dalam keadaan **ON**.",
            ephemeral: true,
          });
        }

        eventVoiceActive = true;
        const now = Date.now();

        // Langsung catat peserta yang sudah berada di voice dan memenuhi syarat
        for (const channel of interaction.guild.channels.cache.values()) {
          if (
            !channel.isVoiceBased() ||
            channel.id === interaction.guild.afkChannelId
          ) {
            continue;
          }
          for (const member of channel.members.values()) {
            if (member.user.bot) continue;
            if (isEligibleForEvent(member.voice)) {
              eventVoiceJoinTimes.set(
                `${interaction.guild.id}-${member.id}`,
                now,
              );
            }
          }
        }

        markDirty();
        saveData();
        return await interaction.reply(
          "▶️ **Voice Event** telah **DIAKTIFKAN**! Durasi voice member unmute dan undeafen mulai direkam.",
        );
      }

      if (aksi === "off") {
        if (!eventVoiceActive) {
          return await interaction.reply({
            content: "Timer event sudah dalam keadaan **OFF**.",
            ephemeral: true,
          });
        }

        eventVoiceActive = false;
        flushAllEventVoiceSession(); // Simpan semua sesi aktif sebelum dimatikan
        markDirty();
        saveData();
        return await interaction.reply(
          "⏸️ **Voice Event** telah **DINONAKTIFKAN**. Semua sesi aktif sudah disimpan ke `Data Tracker`.",
        );
      }

      if (aksi === "reset") {
        eventVoiceJoinTimes.clear();
        eventVoiceTime.clear();
        markDirty();
        saveData();
        return await interaction.reply(
          "🔄 Seluruh data durasi **event voice** telah direset ke `0`.",
        );
      }
      break;
    }

    case "setup-lady": {
      if (!interaction.guild || !interaction.channel) {
        return interaction.reply({
          content: "Command ini hanya bisa dipakai di server.",
          flags: MessageFlags.Ephemeral,
        });
      }

      if (
        !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
      ) {
        return interaction.reply({
          content: "Command ini khusus Administrator.",
          flags: MessageFlags.Ephemeral,
        });
      }

      const panelEmbed = new EmbedBuilder()
        .setColor(0x1a1625)
        .setTitle("Lady Verification — NOCTURNE")
        .setDescription(
          `Klik tombol di bawah untuk membuka **private channel** verifikasi bersama <@&${LADY_CONFIG.VERIFIER_ROLE_ID}>.\n\n` +
            "**Metode: Voice Check**\n" +
            "Ngobrol singkat 5–10 detik bersama verifier untuk memastikan suara asli.\n\n",
        );

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("lady_open")
          .setLabel("Verify Lady")
          .setStyle(ButtonStyle.Secondary),
      );

      await interaction.channel.send({
        embeds: [panelEmbed],
        components: [row],
      });
      return interaction.reply({
        content: "Panel Lady Verification berhasil dikirim.",
        flags: MessageFlags.Ephemeral,
      });
    }

    case "setup-intro": {
      try {
        const targetChannelId =
          process.env.INTRO_CHANNEL_ID || interaction.channelId;
        const targetChannel =
          await interaction.client.channels.fetch(targetChannelId);

        if (!targetChannel || !targetChannel.isTextBased()) {
          await interaction.reply({
            content: "Channel intro tidak ditemukan atau bukan text channel.",
            flags: MessageFlags.Ephemeral,
          });
          break;
        }

        const embed = new EmbedBuilder()
          .setColor(0x141824)
          .setTitle("✦ Introduce Yourself")
          .setDescription(
            "New here? Tell us a little about yourself.\n\n" +
              "> *Share as much or as little as you're comfortable with.*\n" +
              "> *Welcome to Nocturne. ✦*",
          );

        const panelMessage = await targetChannel.send({
          embeds: [embed],
          components: [buildIntroButtonRow()],
        });

        // Simpan sebagai pemegang tombol aktif pertama (dan lepas tombol lama jika /setup-intro diulang)
        await moveIntroButtonTo(targetChannel, panelMessage.id);

        await interaction.reply({
          content: `Panel introduction berhasil dikirim ke <#${targetChannel.id}>.`,
          flags: MessageFlags.Ephemeral,
        });
      } catch (err) {
        console.error("Panel gagal dikirim:", err);
        if (!interaction.replied && !interaction.deferred) {
          await interaction
            .reply({
              content:
                "Gagal mengirim panel introduction. Cek console untuk detailnya.",
              flags: MessageFlags.Ephemeral,
            })
            .catch(() => {});
        }
      }
      break;
    }

    default:
      await interaction.reply({
        content: "Perintah tidak dikenali.",
        ephemeral: true,
      });

    case "custom-profile": {
      if (!interaction.inGuild() || !interaction.guild) {
        return interaction.reply({
          content: "Command ini cuma bisa dipakai di dalam server.",
          flags: MessageFlags.Ephemeral,
        });
      }

      if (
        !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
      ) {
        return interaction.reply({
          content: "Command ini khusus Administrator server ya.",
          flags: MessageFlags.Ephemeral,
        });
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const panel = await buildCustomProfilePanel(interaction.guild);
      return interaction.editReply(panel);
    }
  } // tutup switch
});

// event listen hanya sekali saat bot berhasil nyala
client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Siap! Berhasil Login sebagai ${readyClient.user.tag}`);

  for (const guild of readyClient.guilds.cache.values()) {
    await cacheInvites(guild);
  }

  readyClient.user.setPresence({
    activities: [
      {
        name: "custom",
        state: `⚙️ Siap Melayani ${readyClient.guilds.cache.size} Server! 💡`,
        type: ActivityType.Custom,
      },
    ],
    status: "online",
  });
});

// chat tracker
client.on(Events.MessageCreate, (message) => {
  if (message.author.bot || !message.guild) return;

  const key = `${message.guild.id}-${message.author.id}`;
  const current = chatCount.get(key) ?? 0;
  chatCount.set(key, current + 1);
  markDirty();
});

client.on(Events.InviteCreate, (invite) => {
  const codeUses = inviteCache.get(invite.guild.id) ?? new Map();
  codeUses.set(invite.code, invite.uses ?? 0);
  inviteCache.set(invite.guild.id, codeUses);
});

client.on(Events.GuildMemberAdd, async (member) => {
  const oldInvites = inviteCache.get(member.guild.id);
  const newInvites = await member.guild.invites.fetch().catch(() => null);
  if (!oldInvites || !newInvites) return;

  const usedInvite = newInvites.find(
    (inv) => (inv.uses ?? 0) > (oldInvites.get(inv.code) ?? 0),
  );

  const updatedUses = new Map();
  newInvites.forEach((inv) => updatedUses.set(inv.code, inv.uses ?? 0));
  inviteCache.set(member.guild.id, updatedUses);

  if (usedInvite?.inviter) {
    const inviterKey = `${member.guild.id}-${usedInvite.inviter.id}`;
    const totalInvites = inviteCount.get(inviterKey) ?? 0;
    inviteCount.set(inviterKey, totalInvites + 1);
    markDirty();

    console.log(
      `${member.user.tag} bergabung lewat invite ${usedInvite.code} milik ${usedInvite.inviter.tag}`,
    );
  }
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  const key = `${member.guild.id}-${member.id}`;

  // member pertama masuk voice channel
  if (!oldState.channelId && newState.channelId) {
    voiceJoinTimes.set(key, Date.now());
  }
  // member keluar voice channel
  else if (oldState.channelId && !newState.channelId) {
    const joinTime = voiceJoinTimes.get(key);
    if (joinTime) {
      const sessionSeconds = Math.floor((Date.now() - joinTime) / 1000);
      const totalSeconds = (voiceTime.get(key) ?? 0) + sessionSeconds;

      voiceTime.set(key, totalSeconds);
      voiceJoinTimes.delete(key);
      markDirty();
    }
  }

  // --- TRACKER VOICE KHUSUS EVENT ---
  if (!eventVoiceActive) return;

  const wasEligible = isEligibleForEvent(oldState);
  const isNowEligible = isEligibleForEvent(newState);

  if (!wasEligible && isNowEligible) {
    eventVoiceJoinTimes.set(key, Date.now());
  } else if (wasEligible && !isNowEligible) {
    const joinTime = eventVoiceJoinTimes.get(key);
    if (joinTime) {
      const sessionSeconds = Math.floor((Date.now() - joinTime) / 1000);
      eventVoiceTime.set(key, (eventVoiceTime.get(key) ?? 0) + sessionSeconds);
      eventVoiceJoinTimes.delete(key);
      markDirty();
    }
  }
});

// handle exit, force savedata
function handleExit() {
  flushAllEventVoiceSession();
  saveData();
  process.exit(0);
}

process.on("SIGINT", handleExit);
process.on("SIGTERM", handleExit);

// login discord lewat .env
client.login(process.env.DISCORD_TOKEN);
