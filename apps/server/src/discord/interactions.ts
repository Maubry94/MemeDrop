import { MessageFlags, type Interaction } from 'discord.js'
import type {
  BroadcastDrop,
  GetConnectedUsers,
  GetLatestAppVersion,
  StopDropByOwner,
} from '../types.js'
import { discordCommandsByName } from './commands/index.js'
import {
  createInfoEmbed,
  editErrorReply,
  getAvailableDropTargets,
  getCooldownRemainingSeconds,
  userHasAllowedRole,
} from './commands/shared.js'
import type { DiscordCommandContext, RecentDrop } from './commands/types.js'
import {
  getDiscordErrorDetails,
  logDiscordFailure,
  logDropEnqueued,
  measureDiscordPhase,
  runWithDiscordDiagnostics,
} from './diagnostics.js'

type DiscordApiErrorLike = {
  code?: number
}

const handleStopButton = async (
  interaction: Interaction,
  stopDropByOwner: StopDropByOwner,
): Promise<boolean> => {
  if (!interaction.isButton() || !interaction.customId.startsWith('stop-drop:')) {
    return false
  }

  const dropId = interaction.customId.slice('stop-drop:'.length)
  const stopped = stopDropByOwner(dropId, interaction.user.id)

  await interaction.update({
    embeds: [
      createInfoEmbed({
        title: stopped ? 'Drop stoppé' : 'Drop introuvable',
        description: stopped
          ? 'Le drop a été stoppé pour toutes les personnes qui l’avaient reçu.'
          : 'Ce drop est déjà terminé ou n’est plus dans la queue.',
        color: stopped ? 0x34d399 : 0xf59e0b,
      }),
    ],
    components: [],
  })

  return true
}

const handleTargetAutocomplete = async (
  interaction: Interaction,
  context: DiscordCommandContext,
) => {
  if (!interaction.isAutocomplete()) {
    return false
  }

  const command = discordCommandsByName.get(interaction.commandName)

  if (!command) {
    return false
  }

  if (command.autocomplete && await command.autocomplete(interaction, context)) {
    return true
  }

  const focusedOption = interaction.options.getFocused(true)

  if (focusedOption.name !== 'cible') {
    return false
  }

  const search = String(focusedOption.value).trim().toLowerCase()
  const users = getAvailableDropTargets(context.getConnectedUsers, interaction.user.id)
  const matchingUsers = users
    .filter((user) => {
      const name = user.name.toLowerCase()
      return !search || name.includes(search) || user.id.includes(search)
    })
    .slice(0, 25)

  await interaction.respond(
    matchingUsers.map((user) => ({
      name: user.name,
      value: user.id,
    })),
  )

  return true
}

export const createInteractionHandler =
  ({
    getLatestAppVersion,
    publicBaseUrl,
    allowedRoleIds,
    allowedChannelIds,
    dropCooldownSeconds,
    broadcastDrop,
    getConnectedUsers,
    stopDropByOwner,
    diagnosticsEnabled = false,
  }: {
    getLatestAppVersion: GetLatestAppVersion
    publicBaseUrl?: string
    allowedRoleIds: string[]
    allowedChannelIds: string[]
    dropCooldownSeconds: number
    broadcastDrop: BroadcastDrop
    getConnectedUsers: GetConnectedUsers
    stopDropByOwner: StopDropByOwner
    diagnosticsEnabled?: boolean
  }) => {
  const cooldowns = new Map<string, number>()
  const recentDrops: RecentDrop[] = []

  const createContext = (): DiscordCommandContext => ({
    latestAppVersion: getLatestAppVersion(),
    publicBaseUrl,
    allowedRoleIds,
    dropCooldownSeconds,
    cooldowns,
    recentDrops,
    broadcastDrop: (drop) => {
      const result = broadcastDrop(drop)
      logDropEnqueued(drop.id, result === 'queue-full' ? 0 : result)
      return result
    },
    getConnectedUsers,
    stopDropByOwner,
  })

  const handleInteraction = async (interaction: Interaction) => {
    if (await handleStopButton(interaction, stopDropByOwner)) {
      return
    }

    const context = createContext()

    if (await handleTargetAutocomplete(interaction, context)) {
      return
    }

    if (!interaction.isChatInputCommand()) {
      return
    }

    const command = discordCommandsByName.get(interaction.commandName)

    if (!command) {
      return
    }

    console.log(`Commande /${interaction.commandName} reçue de ${interaction.user.tag}.`)

    try {
      if (!command.isDropCommand) {
        if (allowedChannelIds.length && !allowedChannelIds.includes(interaction.channelId)) {
          await interaction.reply({
            embeds: [
              createInfoEmbed({
                title: 'Commande non autorisée ici',
                description: 'Les commandes MemeDrop ne sont pas activées dans ce salon.',
                color: 0xf59e0b,
              }),
            ],
            flags: MessageFlags.Ephemeral,
          })
          return
        }

        await command.execute(interaction, context)
        return
      }

      await measureDiscordPhase('ack', () => interaction.deferReply({
        flags: MessageFlags.Ephemeral,
      }))

      if (allowedChannelIds.length && !allowedChannelIds.includes(interaction.channelId)) {
        await editErrorReply(
          interaction,
          'Commande non autorisée ici',
          'Les commandes MemeDrop ne sont pas activées dans ce salon.',
        )
        return
      }

      if (!userHasAllowedRole(interaction, allowedRoleIds)) {
        await editErrorReply(
          interaction,
          'Drop non autorisé',
          "Tu n'as pas le rôle requis pour envoyer des drops.",
        )
        return
      }

      const remainingCooldown = getCooldownRemainingSeconds(
        interaction.user.id,
        dropCooldownSeconds,
        cooldowns,
      )

      if (remainingCooldown > 0) {
        await editErrorReply(
          interaction,
          'Cooldown actif',
          `Tu pourras renvoyer un drop dans ${remainingCooldown} seconde(s).`,
        )
        return
      }

      const previousCooldown = cooldowns.get(interaction.user.id)
      if (dropCooldownSeconds > 0) {
        cooldowns.set(interaction.user.id, Date.now())
      }

      try {
        const wasSent = await measureDiscordPhase('execute', () => command.execute(interaction, context))
        if (!wasSent && dropCooldownSeconds > 0) {
          if (previousCooldown === undefined) {
            cooldowns.delete(interaction.user.id)
          } else {
            cooldowns.set(interaction.user.id, previousCooldown)
          }
        }
      } catch (error) {
        if (dropCooldownSeconds > 0) {
          if (previousCooldown === undefined) {
            cooldowns.delete(interaction.user.id)
          } else {
            cooldowns.set(interaction.user.id, previousCooldown)
          }
        }
        throw error
      }
    } catch (error) {
      logDiscordFailure(error)
      if ((error as DiscordApiErrorLike)?.code === 10062) {
        console.error(
          `Interaction Discord inconnue pour /${interaction.commandName} (${interaction.id}). ${
            interaction.deferred ? 'Erreur après acquittement initial ; le drop a pu être ajouté à la queue.'
              : "Le drop n'a pas été ajouté à la queue. Vérifie qu'un seul serveur MemeDrop utilise ce bot et que le serveur répond en moins de 3 secondes."
          }`,
        )
        return
      }

      // DiscordAPIError may contain the interaction token in its URL/request.
      console.error(`Erreur lors du traitement de /${interaction.commandName} (${interaction.id}):`, getDiscordErrorDetails(error))
    }
  }

  return (interaction: Interaction) => {
    if (diagnosticsEnabled && interaction.isChatInputCommand()
      && discordCommandsByName.get(interaction.commandName)?.isDropCommand) {
      return runWithDiscordDiagnostics(interaction, () => handleInteraction(interaction))
    }
    return handleInteraction(interaction)
  }
}
