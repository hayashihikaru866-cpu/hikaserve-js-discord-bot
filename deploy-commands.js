import "dotenv/config";
import {
  ApplicationWebhookEventStatus,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  InteractionContextType,
} from "discord.js";

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Membalas dengan Cihuyyy!"),

  new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Menampilkan info user")
    .addUserOption((option) =>
      option
        .setName("target")
        .setDescription("Pilih user yang ingin ditampilkan informasinya")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("serverinfo")
    .setDescription("Menampilkan info server"),

  new SlashCommandBuilder()
    .setName("leaderboard")
    .setDescription("Menampilkan top 10 masing-masing kategori")
    .addStringOption((option) =>
      option
        .setName("kategori")
        .setDescription("Pilih kategori leaderboard")
        .setRequired(true)
        .addChoices(
          { name: "💬 Top Chat", value: "chat" },
          { name: "📩 Top Invite", value: "invite" },
          { name: "🎙️ Top Voice", value: "voice" },
          { name: "🗓️ Voice Event", value: "event_voice" },
        ),
    ),

  new SlashCommandBuilder()
    .setName("eventvoice")
    .setDescription("Kontrol timer Voice Event (Admin)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName("aksi")
        .setDescription("Pilih tindakan untuk timer event")
        .setRequired(true)
        .addChoices(
          { name: "▶️ ON (Mulai Hitung)", value: "on" },
          { name: "⏸️ OFF (Jeda/Hentikan)", value: "off" },
          { name: "🔄 RESET (Hapus Data Event)", value: "reset" },
        ),
    ),

  new SlashCommandBuilder()
    .setName("setup-lady")
    .setDescription("Kirim panel Lady Verification di channel ini")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("setup-intro")
    .setDescription("Kirim panel Introduction di channel ini")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("custom-profile")
    .setDescription("Buka panel pengaturan profil HikaServe di server ini")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts(InteractionContextType.Guild),
].map((command) => command.toJSON());

const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log(
      `Mulai mendaftarkan ${commands.length} slash command secara global...`,
    );

    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), {
      body: commands,
    });

    console.log(
      "✅ Berhasil mendaftarkan seluruh slash command secara global!",
    );
  } catch (error) {
    console.error("Gagal mendaftarkan command:", error);
  }
})();
