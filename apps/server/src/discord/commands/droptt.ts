import { SlashCommandBuilder } from 'discord.js'
import { resolveTikTokVideo } from '../../utils/tiktok.js'
import {
  createBaseDrop,
  broadcastDropAndReply,
  editErrorReply,
  getTargetUser,
  withTarget,
} from './shared.js'
import type { MemeDropCommand } from './types.js'

export const dropTikTokCommand: MemeDropCommand = {
  data: new SlashCommandBuilder()
    .setName('droptt')
    .setDescription('Envoyer une vidéo ou un diaporama photo TikTok via MemeDrop')
    .addStringOption((option) =>
      option
        .setName('lien')
        .setDescription('Lien d’une vidéo ou d’un diaporama photo TikTok')
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName('legende')
        .setDescription('Légende optionnelle')
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('cible')
        .setDescription('Envoyer le drop uniquement à cette personne')
        .setRequired(false)
        .setAutocomplete(true),
    )
    .addBooleanOption((option) =>
      option
        .setName('anonyme')
        .setDescription('Masquer ton pseudo et ton avatar sur le drop')
        .setRequired(false),
    ),
  isDropCommand: true,
  execute: async (interaction, context) => {
    const { getConnectedUsers } = context
    const link = interaction.options.getString('lien', true)
    const caption = interaction.options.getString('legende')
    const isAnonymous = interaction.options.getBoolean('anonyme') ?? false
    const hasTarget = Boolean(interaction.options.getString('cible'))
    const targetUser = await getTargetUser(interaction, getConnectedUsers)

    if (hasTarget && !targetUser) {
      await editErrorReply(
        interaction,
        'Cible indisponible',
        'La personne doit être connectée à MemeDrop avec les drops activés.',
      )
      return false
    }

    const tiktokVideo = await resolveTikTokVideo(link)

    if (!tiktokVideo) {
      await editErrorReply(
        interaction,
        'Lien TikTok indisponible',
        'Essaie avec le lien complet de la vidéo ou du diaporama photo plutôt qu’un lien raccourci.',
      )
      return false
    }

    const dropId = `tiktok-${tiktokVideo.id}-${Date.now()}`
    const drop = withTarget({
      id: dropId,
      url: tiktokVideo.url,
      contentType: 'video/tiktok',
      fileName: null,
      tiktokVideoId: tiktokVideo.id,
      ...createBaseDrop(interaction, caption, isAnonymous),
    }, targetUser)
    return broadcastDropAndReply(interaction, context, drop, targetUser, 'Drop TikTok envoyé')
  },
}
