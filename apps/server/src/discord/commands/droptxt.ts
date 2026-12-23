import { randomUUID } from 'node:crypto'
import { SlashCommandBuilder } from 'discord.js'
import {
  createBaseDrop,
  broadcastDropAndReply,
  editErrorReply,
  getTargetUser,
  withTarget,
} from './shared.js'
import type { MemeDropCommand } from './types.js'

export const TEXT_DROP_MAX_LENGTH = 500
export const TEXT_DROP_CONTENT_TYPE = 'text/plain'

export const dropTextCommand: MemeDropCommand = {
  data: new SlashCommandBuilder()
    .setName('droptxt')
    .setDescription('Afficher un texte via MemeDrop')
    .addStringOption((option) =>
      option
        .setName('texte')
        .setDescription('Texte à afficher sur l’overlay')
        .setRequired(true)
        .setMaxLength(TEXT_DROP_MAX_LENGTH),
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
    const text = interaction.options.getString('texte', true).trim()
    const isAnonymous = interaction.options.getBoolean('anonyme') ?? false
    const hasTarget = Boolean(interaction.options.getString('cible'))
    const targetUser = await getTargetUser(interaction, getConnectedUsers)

    if (!text) {
      await editErrorReply(
        interaction,
        'Texte manquant',
        'Écris le texte à afficher sur l’overlay.',
      )
      return false
    }

    if (hasTarget && !targetUser) {
      await editErrorReply(
        interaction,
        'Cible indisponible',
        'La personne doit être connectée à MemeDrop avec les drops activés.',
      )
      return false
    }

    const drop = withTarget({
      id: `text-${randomUUID()}`,
      url: '',
      contentType: TEXT_DROP_CONTENT_TYPE,
      fileName: null,
      ...createBaseDrop(interaction, text, isAnonymous),
    }, targetUser)
    return broadcastDropAndReply(interaction, context, drop, targetUser, 'Drop texte envoyé')
  },
}
