import { randomUUID } from 'node:crypto'
import { SlashCommandBuilder } from 'discord.js'
import {
  broadcastDropAndReply,
  editErrorReply,
  getSelfDropTarget,
  getTargetUser,
  withTarget,
} from './shared.js'
import type { MemeDropCommand } from './types.js'

export const redropCommand: MemeDropCommand = {
  data: new SlashCommandBuilder()
    .setName('redrop')
    .setDescription('Renvoyer un drop récent')
    .addStringOption((option) =>
      option
        .setName('drop')
        .setDescription('Drop récent à renvoyer')
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName('cible')
        .setDescription('Changer la cible du drop (par défaut : destinataire d’origine)')
        .setRequired(false)
        .setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName('legende')
        .setDescription('Remplacer la légende du drop')
        .setRequired(false),
    ),
  isDropCommand: true,
  execute: async (interaction, context) => {
    const { getConnectedUsers, recentDrops } = context
    const recentDropId = interaction.options.getString('drop', true)
    const caption = interaction.options.getString('legende')
    const recentDrop = recentDrops.find(
      (entry) => entry.id === recentDropId && entry.ownerId === interaction.user.id,
    )
    if (!recentDrop) {
      await editErrorReply(
        interaction,
        'Drop introuvable',
        "Ce drop n’est plus disponible dans ton historique récent.",
      )
      return false
    }

    const requestedTargetId = interaction.options.getString('cible')
    const targetId = requestedTargetId ?? recentDrop.drop.targetUserId
    // Only an inherited /dropme target can bypass the usual self-target restriction.
    const targetUser = requestedTargetId === null && targetId === interaction.user.id
      ? await getSelfDropTarget(interaction, getConnectedUsers)
      : await getTargetUser(interaction, getConnectedUsers, targetId)

    if (targetId != null && !targetUser) {
      await editErrorReply(
        interaction,
        'Cible indisponible',
        'La personne doit être connectée à MemeDrop avec les drops activés.',
      )
      return false
    }

    const drop = withTarget({
      ...recentDrop.drop,
      id: `redrop-${randomUUID()}`,
      caption: caption ?? recentDrop.drop.caption,
      ownerId: interaction.user.id,
      createdAt: new Date().toISOString(),
    }, targetUser)
    return broadcastDropAndReply(interaction, context, drop, targetUser, 'Drop renvoyé')
  },
  autocomplete: async (interaction, { recentDrops }) => {
    const focusedOption = interaction.options.getFocused(true)

    if (focusedOption.name !== 'drop') {
      return false
    }

    const search = String(focusedOption.value).trim().toLowerCase()
    const matchingDrops = recentDrops
      .filter((drop) => drop.ownerId === interaction.user.id)
      .filter((drop) => !search || drop.label.toLowerCase().includes(search))
      .slice(0, 25)

    await interaction.respond(
      matchingDrops.map((drop) => ({
        name: drop.label,
        value: drop.id,
      })),
    )

    return true
  },
}
