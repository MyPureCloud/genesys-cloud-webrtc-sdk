/* eslint @typescript-eslint/no-explicit-any: "off" */
import { SimpleMockSdk, MockSession, MockStream, MockTrack, random } from '../../test-utils';
import { GenesysCloudWebrtcSdk } from '../../../src/client';
import { SessionManager } from '../../../src/sessions/session-manager';
import BaseSessionHandler from '../../../src/sessions/base-session-handler';
import { SessionTypes, CommunicationStates, SdkErrorTypes } from '../../../src/types/enums';
import * as mediaUtils from '../../../src/media/media-utils';
import * as utils from '../../../src/utils';
import { IParticipantsUpdate, IParticipantUpdate, IExtendedMediaSession, IConversationParticipant, VideoMediaSession, MemberStatusMessage } from '../../../src/types/interfaces';
import VideoSessionHandler from '../../../src/sessions/video-session-handler';
import { ConversationUpdate, IConversationParticipantFromEvent, IParticipantVideo, IPersonDetails } from '../../../src/';
import { JsonRpcMessage } from 'genesys-cloud-streaming-client';
import { jwtDecode } from 'jwt-decode';

jest.mock('jwt-decode', () => ({
  jwtDecode: jest.fn()
}));

let handler: VideoSessionHandler;
let mockSdk: GenesysCloudWebrtcSdk;
let mockSessionManager: SessionManager;
let userId: string;

beforeEach(() => {
  jest.clearAllMocks();
  mockSdk = (new SimpleMockSdk() as any);
  (mockSdk as any).isGuest = true;
  mockSdk._config.autoConnectSessions = true;

  mockSessionManager = new SessionManager(mockSdk);
  handler = new VideoSessionHandler(mockSdk, mockSessionManager);

  userId = random();
  mockSdk._personDetails = { id: userId } as any;
});

describe('shouldHandleSessionByJid', () => {
  it('should rely on isSoftphoneJid', () => {
    jest.spyOn(utils, 'isVideoJid').mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(handler.shouldHandleSessionByJid('sdlkf')).toBeFalsy();
    expect(handler.shouldHandleSessionByJid('sdlfk')).toBeTruthy();
  });
});

describe('getUserParticipantFromConversationEvent()', () => {
  const conversationId = 'call-home-to-asgard';
  const userId = 'loki';
  let converversationUpdate: ConversationUpdate;
  let participant1: IConversationParticipantFromEvent;
  let participant2: IConversationParticipantFromEvent;
  let video: IParticipantVideo;

  beforeEach(() => {
    mockSdk._personDetails = { id: userId } as IPersonDetails;

    participant1 = {
      id: 'party#1',
      purpose: 'totalk',
      userId,
      videos: [],
      calls: []
    };

    participant2 = {
      id: 'party#2',
      purpose: 'tolisten',
      userId,
      videos: [],
      calls: []
    };

    converversationUpdate = new ConversationUpdate({ id: conversationId, participants: [participant1, participant2] });

    video = {
      peerCount: 0,
      context: 'asdf',
      state: CommunicationStates.connected,
      audioMuted: false,
      videoMuted: false,
      sharingScreen: false,
      id: 'something'
    };
  });

  it('should return void if no update', () => {
    expect(handler.getUserParticipantFromConversationEvent(undefined as any)).toBe(undefined);
  });

  it('should return void if no participant found with the auth userId', () => {
    converversationUpdate.participants = [{ ...participant2, userId: 'not-loki' }];
    expect(handler.getUserParticipantFromConversationEvent(converversationUpdate)).toBe(undefined);
    expect(mockSdk.logger.warn).toHaveBeenCalledWith('user not found on conversation as a participant', { conversationId }, undefined);
  });

  it('should return the participant that matches the auth userId', () => {
    expect(handler.getUserParticipantFromConversationEvent(converversationUpdate)).toEqual(participant2);
  });

  it('should return the first participant with calls', () => {
    participant1.userId = userId;
    participant1.videos = [];
    participant2.userId = userId;
    participant2.videos = [video];
    converversationUpdate.participants = [participant1, participant2];

    expect(handler.getUserParticipantFromConversationEvent(converversationUpdate)).toEqual(participant2);
  });

  it('should return the most recent participant if there are no calls on any of them', () => {
    expect(handler.getUserParticipantFromConversationEvent(converversationUpdate)).toEqual(participant2);
  });
});

describe('findLocalParticipantInConversationUpdate', () => {
  it('should return null if not found', () => {
    expect(handler.findLocalParticipantInConversationUpdate({ id: '1231', participants: [] })).toBe(null);
  });

  it('should return the user', () => {
    const userId = '444kjskdk';
    mockSdk._personDetails = { id: userId } as any;
    const participant1 = {
      id: '7b809e10-fb79-4420-9d5f-69d232ddf490',
      userId: 'dad93e0d-31fa-4fd2-8fc4-d9d3f214ddcf',
      purpose: 'user',
      videos: [
        {
          state: CommunicationStates.connected,
          id: '5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5',
          context: '5d1130ff978496186c5ce304@conference.test-valve-1ym37mj1kao.orgspan.com',
          audioMuted: false,
          videoMuted: true,
          sharingScreen: false,
          peerCount: 0
        }
      ]
    };

    const local = {
      id: '7sdffs-4420-9d5f-69d232ddf490',
      userId,
      purpose: 'user',
      videos: [
        {
          state: CommunicationStates.connected,
          id: '5e2bf9b855125-b89b-756b6bd0b3d5',
          context: '5d1130ff978496186c5ce304@conference.test-valve-1ym37mj1kao.orgspan.com',
          audioMuted: false,
          videoMuted: true,
          sharingScreen: false,
          peerCount: 0
        }
      ]
    };

    const conversationUpdate = new ConversationUpdate({
      id: 'ff5a3ba2-373b-42c7-912a-5309a2656095',
      participants: [participant1, local]
    });

    const expected = {
      address: null,
      confined: null,
      direction: null,
      id: local.id,
      state: local.videos[0].state,
      purpose: local.purpose,
      userId: local.userId,
      muted: local.videos[0].audioMuted,
      videoMuted: local.videos[0].videoMuted
    };

    expect(handler.findLocalParticipantInConversationUpdate(conversationUpdate)).toEqual(expected);
  });
});

describe('handleConversationUpdate', () => {
  let conversationUpdate: ConversationUpdate;
  let participant1: any;

  beforeEach(() => {
    participant1 = {
      id: '7b809e10-fb79-4420-9d5f-69d232ddf490',
      userId: 'dad93e0d-31fa-4fd2-8fc4-d9d3f214ddcf',
      purpose: 'user',
      name: 'Patrick Star',
      videos: [
        {
          state: CommunicationStates.connected,
          id: '5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5',
          context: '5d1130ff978496186c5ce304@conference.test-valve-1ym37mj1kao.orgspan.com',
          audioMuted: false,
          videoMuted: true,
          sharingScreen: false,
          peerCount: 0,
          self: { name: 'Agent Alias' }
        }
      ]
    };

    conversationUpdate = {
      id: 'ff5a3ba2-373b-42c7-912a-5309a2656095',
      participants: [participant1]
    };

    jest.spyOn(handler, 'findLocalParticipantInConversationUpdate').mockReturnValue(null);
  });

  it('should include the participant alias as the name and purpose on the emitted update', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    participant1.purpose = 'agent';

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0]).toEqual(expect.objectContaining({
      participantId: participant1.id,
      userId: participant1.userId,
      name: 'Agent Alias',
      purpose: 'agent'
    }));
    expect(emittedUpdate.addedParticipants[0].name).toEqual('Agent Alias');
  });

  it('should leave the name undefined, not fall back to the real name, if the video has no alias', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    delete participant1.videos[0].self;

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect(session.emit).toHaveBeenCalledTimes(1);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].name).toBe(undefined);
    expect(emittedUpdate.activeParticipants[0].purpose).toEqual('user');
  });

  it('should include the agent profile image on the emitted update', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    const agentProfileImage = [
      { resolution: 'x150', imageUri: 'https://api-downloads.example.com/image-files/150x150.jpg' },
      { resolution: 'x800', imageUri: 'https://api-downloads.example.com/image-files/800x800.jpg' },
      { resolution: 'x1024', imageUri: 'https://api-downloads.example.com/image-files/1024x1024.jpg' }
    ];
    participant1.purpose = 'agent';
    participant1.videos[0].agentProfileImage = agentProfileImage;

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].agentProfileImage).toEqual(agentProfileImage);
    expect(emittedUpdate.addedParticipants[0].agentProfileImage).toEqual(agentProfileImage);
  });

  it('should leave the agent profile image undefined if the video has none', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].agentProfileImage).toBe(undefined);
  });

  it('should include the communicationId of the connected video on the emitted update', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].communicationId).toEqual('5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5');
    expect(emittedUpdate.addedParticipants[0].communicationId).toEqual('5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5');
  });

  it('should use the connected video communicationId rather than the first video', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    participant1.videos.unshift({
      ...participant1.videos[0],
      id: 'a5a9e35a-9a26-4c1a-9f8f-0e6b1a2f1ac5',
      state: CommunicationStates.terminated
    });

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].communicationId).toEqual('5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5');
  });

  it('should include the agent alias and communicationId when the local participant cannot be resolved (guest flow)', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    /* guests have no `_personDetails.id` to match on, so the local participant is never found */
    (handler.findLocalParticipantInConversationUpdate as jest.Mock).mockReturnValue(null);
    participant1.purpose = 'agent';

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect(session.emit).toHaveBeenCalledTimes(1);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect((session as any).pcParticipant).toBe(null);

    const agent = emittedUpdate.activeParticipants.find((participant) => participant.purpose === 'agent');
    expect(agent.name).toEqual('Agent Alias');
    expect(agent.communicationId).toEqual('5e2bf9b8-c9d5-4975-b89b-756b6bd0b3d5');
    expect(emittedUpdate.conversationId).toEqual(conversationUpdate.id);
  });

  it('should not fall back to the real name when the alias is empty', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    participant1.videos[0].self = {};

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].name).toBe(undefined);
  });

  it.each([true, false])('should use the alias regardless of auth type (isJwtAuth: %s)', (isJwtAuth) => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    Object.defineProperty(mockSdk, 'isJwtAuth', { get: () => isJwtAuth });
    participant1.purpose = 'agent';

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].name).toEqual('Agent Alias');
  });

  it('should use the alias for non-agent participants', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    participant1.purpose = 'customer';

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants[0].name).toEqual('Agent Alias');
  });

  it('should set the localParticipant on the session', () => {
    const localParticipant = {} as any;
    (handler.findLocalParticipantInConversationUpdate as jest.Mock).mockReturnValue(localParticipant);

    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect((session as any).pcParticipant).toBe(localParticipant);
  });

  it('activeParticipants should only include participants with video communications', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    // add 2 participants
    const participant2 = JSON.parse(JSON.stringify(participant1));
    participant2.id = '4441k2j1kj412j41l2k4';
    delete participant2.videos;
    const participant3 = JSON.parse(JSON.stringify(participant1));
    participant3.id = 'mgm54m5534l3nl';
    participant3.calls = participant3.videos;
    delete participant3.videos;
    conversationUpdate.participants.push(participant2, participant3);

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect(session.emit).toHaveBeenCalledTimes(1);

    const emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants.length).toEqual(1);
    expect(emittedUpdate.removedParticipants.length).toEqual(0);
  });

  it('should diff added participants', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect(session.emit).toHaveBeenCalledTimes(1);

    let emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.addedParticipants.length).toEqual(1);
    expect(emittedUpdate.addedParticipants[0].participantId).toEqual(participant1.id);
    expect(emittedUpdate.activeParticipants.length).toEqual(1);

    // add 2 participants
    const participant2 = JSON.parse(JSON.stringify(participant1));
    participant2.id = '4441k2j1kj412j41l2k4';
    const participant3 = JSON.parse(JSON.stringify(participant1));
    participant3.id = 'mgm54m5534l3nl';
    conversationUpdate.participants.push(participant2, participant3);

    session.emit.mockReset();
    handler.handleConversationUpdate(conversationUpdate, [session] as any);
    expect(session.emit).toHaveBeenCalledTimes(1);

    emittedUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.addedParticipants.length).toEqual(2);
    expect(emittedUpdate.removedParticipants.length).toEqual(0);
    expect(emittedUpdate.addedParticipants[0].participantId).toEqual(participant2.id);
    expect(emittedUpdate.activeParticipants.length).toEqual(3);
    expect(emittedUpdate.addedParticipants[1].participantId).toEqual(participant3.id);
  });

  it('should diff removed participants', () => {
    const session = {
      emit: jest.fn(),
      conversationId: conversationUpdate.id
    };

    // add 2 participants
    const participant2 = JSON.parse(JSON.stringify(participant1));
    participant2.id = '4441k2j1kj412j41l2k4';
    const participant3 = JSON.parse(JSON.stringify(participant1));
    participant3.id = 'mgm54m5534l3nl';
    conversationUpdate.participants.push(participant2, participant3);

    handler.handleConversationUpdate(conversationUpdate, [session] as any);

    expect(session.emit).toHaveBeenCalledTimes(1);

    let emittedUpdate: IParticipantsUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants.length).toEqual(3);
    expect(emittedUpdate.removedParticipants.length).toEqual(0);

    session.emit.mockReset();

    participant2.videos[0].state = CommunicationStates.disconnected;

    handler.handleConversationUpdate(conversationUpdate, [session] as any);
    expect(session.emit).toHaveBeenCalledTimes(1);

    emittedUpdate = session.emit.mock.calls[0][1];
    expect(emittedUpdate.activeParticipants.length).toEqual(2);
    expect(emittedUpdate.addedParticipants.length).toEqual(0);
    expect(emittedUpdate.removedParticipants.length).toEqual(1);
    expect(emittedUpdate.removedParticipants[0].participantId).toEqual(participant2.id);
  });
});

describe('startSession', () => {
  it('should post to video conference api', async () => {
    const roomJid = '123@conference.com';

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    jest.spyOn(utils, 'requestApi').mockResolvedValue({ data: 'sldk' });
    await handler.startSession({ jid: roomJid, sessionType: SessionTypes.collaborateVideo });

    const expected = JSON.stringify({
      roomId: roomJid,
      participant: {
        address: 'part1@test.com'
      }
    });

    expect(utils.requestApi).toHaveBeenCalledWith('/conversations/videos', { method: 'post', data: expected });
  });

  it('should post to video conference api with an invitee', async () => {
    const roomJid = '123@conference.com';

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    jest.spyOn(utils, 'requestApi').mockResolvedValue({ data: 'sldk' });
    await handler.startSession({ jid: roomJid, inviteeJid: 'sndkkf@conference.com', sessionType: SessionTypes.collaborateVideo });

    const expected = JSON.stringify({
      roomId: roomJid,
      participant: {
        address: 'sndkkf@conference.com'
      }
    });

    expect(utils.requestApi).toHaveBeenCalledWith('/conversations/videos', { method: 'post', data: expected });
  });

  it('should track requested video conferences', async () => {
    const roomJid = '123@conference.com';

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    jest.spyOn(utils, 'requestApi').mockResolvedValue({ data: 'sldk' });
    await handler.startSession({ jid: roomJid, sessionType: SessionTypes.collaborateVideo });

    expect(Object.values(handler.requestedSessions).length).toBe(1);
  });

  it('should log error on video conference failure', async () => {
    const roomJid = '123@conference.com';
    const error = new Error('test');
    jest.spyOn(utils, 'requestApi').mockRejectedValue(error);

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    const logSpy = jest.spyOn(mockSdk.logger, 'error');
    await expect(handler.startSession({ jid: roomJid, sessionType: SessionTypes.collaborateVideo })).rejects.toBe(error);

    expect(logSpy).toHaveBeenCalledWith('Failed to request video conference session', expect.anything(), undefined);
    expect(Object.values(handler.requestedSessions).length).toBe(0);
  });

  it('should post to video meeting api', async () => {
    const meetingId = '123abc';

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    jest.spyOn(utils, 'requestApi').mockResolvedValue({ data: 'sldk' });
    await handler.startSession({ meetingId: meetingId, sessionType: SessionTypes.collaborateVideo });

    const expected = JSON.stringify({
      meetingId: meetingId,
      participant: {
        address: 'part1@test.com'
      }
    });

    expect(utils.requestApi).toHaveBeenCalledWith('/conversations/videos/participants', { method: 'post', data: expected });
  });

  it('should track requested video meetings', async () => {
    const meetingId = '123abc';

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    jest.spyOn(utils, 'requestApi').mockResolvedValue({ data: 'sldk' });
    await handler.startSession({ meetingId: meetingId, sessionType: SessionTypes.collaborateVideo });

    expect(Object.values(handler.requestedMeetingSessions).length).toBe(1);
  });

  it('should log error on meeting failure', async () => {
    const meetingId = '123@conference.com';
    const error = new Error('test');
    jest.spyOn(utils, 'requestApi').mockRejectedValue(error);

    mockSdk._personDetails = {
      chat: {
        jabberId: 'part1@test.com'
      }
    } as any;

    const logSpy = jest.spyOn(mockSdk.logger, 'error');
    await expect(handler.startSession({ meetingId: meetingId, sessionType: SessionTypes.collaborateVideo })).rejects.toBe(error);

    expect(logSpy).toHaveBeenCalledWith('Failed to request video meeting session', expect.anything(), undefined);
    expect(Object.values(handler.requestedMeetingSessions).length).toBe(0);
  });

  describe('startSession with JWT', () => {
    const mockJwt = 'test.jwt.token';
    const mockJid = 'test-jid';
    const mockConversationId = 'test-conversation-id';
    const mockSourceCommunicationId = 'test-source-id';

    beforeEach(() => {
      mockSdk._config.jwt = mockJwt;
      (mockSdk._streamingConnection as any).webrtcSessions = {
        initiateRtcSession: jest.fn().mockResolvedValue(undefined)
      };
    });

    it('should start video session with JWT data', async () => {
      (jwtDecode as jest.Mock).mockReturnValue({
        data: {
          jid: mockJid,
          conversationId: mockConversationId,
          sourceCommunicationId: mockSourceCommunicationId
        }
      });

      const result = await handler.startSession({
        jid: mockJid,
        sessionType: SessionTypes.collaborateVideo
      });

      expect(mockSdk._streamingConnection.webrtcSessions.initiateRtcSession).toHaveBeenCalledWith({
        jid: mockJid,
        conversationId: mockConversationId,
        sourceCommunicationId: mockSourceCommunicationId,
        mediaPurpose: SessionTypes.collaborateVideo,
        sessionType: handler.sessionType
      });

      expect(result).toEqual({ conversationId: mockConversationId });
    });

    it.each(['consented', 'declined', 'notCollected', 'recordingNotAllowed'] as const)(
      'should not send recordingConsent "%s" on the join and hold it for the accept',
      async (recordingConsent) => {
        (jwtDecode as jest.Mock).mockReturnValue({
          data: {
            jid: mockJid,
            conversationId: mockConversationId,
            sourceCommunicationId: mockSourceCommunicationId
          }
        });

        await handler.startSession({
          jid: mockJid,
          recordingConsent,
          sessionType: SessionTypes.collaborateVideo
        });

        expect(mockSdk._streamingConnection.webrtcSessions.initiateRtcSession).toHaveBeenCalledWith({
          jid: mockJid,
          conversationId: mockConversationId,
          sourceCommunicationId: mockSourceCommunicationId,
          mediaPurpose: SessionTypes.collaborateVideo,
          sessionType: handler.sessionType
        });
        expect(handler.pendingRecordingConsents[mockConversationId]).toBe(recordingConsent);
      }
    );

    it.each(['consented', 'declined', 'notCollected', 'recordingNotAllowed'] as const)(
      'should log recordingConsent "%s" for the timeline',
      async (recordingConsent) => {
        (jwtDecode as jest.Mock).mockReturnValue({
          data: { jid: mockJid, conversationId: mockConversationId, sourceCommunicationId: mockSourceCommunicationId }
        });
        const logSpy = jest.spyOn(handler as any, 'log');
        await handler.startSession({ jid: mockJid, recordingConsent, sessionType: SessionTypes.collaborateVideo });
        expect(logSpy).toHaveBeenCalledWith('info', 'video recording consent', {
          conversationId: mockConversationId,
          recordingConsent
        });
      }
    );
    it('should log recordingConsent as "absent" when not supplied', async () => {
      (jwtDecode as jest.Mock).mockReturnValue({
        data: { jid: mockJid, conversationId: mockConversationId, sourceCommunicationId: mockSourceCommunicationId }
      });
      const logSpy = jest.spyOn(handler as any, 'log');
      await handler.startSession({ jid: mockJid, sessionType: SessionTypes.collaborateVideo });
      expect(logSpy).toHaveBeenCalledWith('info', 'video recording consent', {
        conversationId: mockConversationId,
        recordingConsent: 'absent'
      });
    });
    it('should not hold a recordingConsent when none is supplied', async () => {
      (jwtDecode as jest.Mock).mockReturnValue({
        data: {
          jid: mockJid,
          conversationId: mockConversationId,
          sourceCommunicationId: mockSourceCommunicationId
        }
      });

      await handler.startSession({
        jid: mockJid,
        sessionType: SessionTypes.collaborateVideo
      });

      expect(handler.pendingRecordingConsents).toEqual({});
    });

    it('should not keep the held recordingConsent when the join fails', async () => {
      (jwtDecode as jest.Mock).mockReturnValue({
        data: { jid: mockJid, conversationId: mockConversationId, sourceCommunicationId: mockSourceCommunicationId }
      });
      (mockSdk._streamingConnection.webrtcSessions.initiateRtcSession as jest.Mock).mockRejectedValueOnce(new Error('join failed'));

      await expect(handler.startSession({
        jid: mockJid,
        recordingConsent: 'consented',
        sessionType: SessionTypes.collaborateVideo
      })).rejects.toThrow('join failed');

      expect(handler.pendingRecordingConsents).toEqual({});
    });

    it('should handle malformed JWT data', async () => {
      (jwtDecode as jest.Mock).mockReturnValue({
        data: {}
      });

      const result = await handler.startSession({
        jid: mockJid,
        sessionType: SessionTypes.collaborateVideo
      });

      expect(result).toEqual({ conversationId: undefined });
    });

    afterEach(() => {
      delete mockSdk._config.jwt;
      jest.resetAllMocks();
    });
  });
});

describe('handlePropose', () => {
  it('should handle requested sessions automatically', async () => {
    const previouslyRequestedJid = '123@conference.com';
    handler.requestedSessions[previouslyRequestedJid] = true;

    const parentHandler = jest.spyOn(BaseSessionHandler.prototype, 'handlePropose');
    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      sessionType: SessionTypes.collaborateVideo,
      fromJid: previouslyRequestedJid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: previouslyRequestedJid
    });

    expect(handler.proceedWithSession).toHaveBeenCalled();
    expect(parentHandler).not.toHaveBeenCalled();
  });

  it('should handle requested meeting sessions automatically', async () => {
    const conferenceJid = '123@conference.com';
    const previouslyRequestedMeetingId = 'abc123';
    handler.requestedMeetingSessions[previouslyRequestedMeetingId] = true;

    const parentHandler = jest.spyOn(BaseSessionHandler.prototype, 'handlePropose');
    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      sessionType: SessionTypes.collaborateVideo,
      fromJid: conferenceJid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: conferenceJid,
      meetingId: previouslyRequestedMeetingId
    });

    expect(handler.proceedWithSession).toBeCalled();
    expect(parentHandler).not.toHaveBeenCalled();
  });

  it('should not emit session if not requested and its a conference', async () => {
    const jid = '123@conference.com';

    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);

    const emitSpy = jest.fn();

    mockSdk.once('pendingSession', emitSpy);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      sessionType: SessionTypes.collaborateVideo,
      fromJid: jid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: jid
    });

    expect(handler.proceedWithSession).not.toHaveBeenCalled();
    expect(mockSdk.logger.debug).toHaveBeenCalledWith(expect.stringMatching(/Propose received.*ignoring/), expect.anything());
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('should not emit session if peer request and the requestor is current user and not requested by this client', async () => {
    const jid = 'peer-123@conference.com';

    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);
    jest.spyOn(utils, 'isPeerVideoJid').mockReturnValue(true);
    jest.spyOn(utils, 'isAgentVideoJid').mockReturnValue(false);

    const emitSpy = jest.fn();

    mockSdk.once('pendingSession', emitSpy);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      fromUserId: userId,
      sessionType: SessionTypes.collaborateVideo,
      fromJid: jid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: jid
    });

    expect(handler.proceedWithSession).not.toHaveBeenCalled();
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it('should emit session if peer request', async () => {
    const jid = 'peer-123@conference.com';

    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);
    jest.spyOn(utils, 'isPeerVideoJid').mockReturnValue(true);
    jest.spyOn(utils, 'isAgentVideoJid').mockReturnValue(false);

    const emitSpy = jest.fn();

    mockSdk.once('pendingSession', emitSpy);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      sessionType: SessionTypes.collaborateVideo,
      fromJid: jid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: jid
    });

    expect(handler.proceedWithSession).not.toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });

  it('should emit session if agent video request', async () => {
    const jid = 'agent-123@conference.com';

    jest.spyOn(handler, 'proceedWithSession').mockResolvedValue(undefined);
    jest.spyOn(utils, 'isPeerVideoJid').mockReturnValue(false);
    jest.spyOn(utils, 'isAgentVideoJid').mockReturnValue(true);

    const emitSpy = jest.fn();

    mockSdk.once('pendingSession', emitSpy);

    await handler.handlePropose({
      id: '1241241',
      sessionId: '1241241',
      sessionType: SessionTypes.collaborateVideo,
      fromJid: jid,
      toJid: '',
      autoAnswer: false,
      conversationId: '141241241',
      originalRoomJid: jid
    });

    expect(handler.proceedWithSession).not.toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalled();
  });
});

describe('handleSessionInit', () => {
  it('should decorate the session', async () => {
    const parentHandler = jest.spyOn(BaseSessionHandler.prototype, 'handleSessionInit').mockResolvedValue(null);
    const session: VideoMediaSession = { on: jest.fn() } as any;

    await handler.handleSessionInit(session);

    expect(parentHandler).toHaveBeenCalled();
    expect(session.startScreenShare).toEqual(expect.any(Function));
    expect(session.stopScreenShare).toEqual(expect.any(Function));
  });
});

describe('acceptSession', () => {
  let parentHandlerSpy: jest.SpyInstance<Promise<any>>;
  let addMediaToSessionSpy: jest.SpyInstance<Promise<void>>;
  let attachIncomingTrackToElementSpy: jest.SpyInstance<HTMLAudioElement>;
  let startMediaSpy: jest.SpyInstance<Promise<MediaStream>>;
  let initialMutesSpy: jest.SpyInstance<Promise<any>>; /* keep this spy */
  let session: VideoMediaSession;
  let media: MediaStream;

  beforeEach(() => {
    media = new MockStream() as any;
    parentHandlerSpy = jest.spyOn(BaseSessionHandler.prototype, 'acceptSession').mockResolvedValue(null);
    addMediaToSessionSpy = jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();
    attachIncomingTrackToElementSpy = jest.spyOn(handler, 'attachIncomingTrackToElement').mockReturnValue({} as HTMLMediaElement);
    startMediaSpy = jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(media);
    initialMutesSpy = jest.spyOn(handler, 'setInitialMuteStates').mockResolvedValue();
    session = new MockSession() as any;
    jest.spyOn(handler, 'setupTransceivers').mockReturnValue();
  });

  it('should throw if no audio element provided', async () => {
    await expect(handler.acceptSession(session, { conversationId: session.conversationId })).rejects.toThrowError(/requires an audioElement/);
  });

  it('should throw if no video element is provided', async () => {
    await expect(handler.acceptSession(session, { conversationId: session.conversationId, audioElement: document.createElement('audio') })).rejects.toThrowError(/requires a videoElement/);
  });

  it('should use default elements', async () => {
    const audio = mockSdk._config.defaults!.audioElement = document.createElement('audio');
    const video = mockSdk._config.defaults!.videoElement = document.createElement('video');

    const incomingTrack = {} as any;
    jest.spyOn(session.pc, 'getReceivers').mockReturnValue([{ track: incomingTrack }] as any);

    attachIncomingTrackToElementSpy.mockReturnValue(audio);

    await handler.acceptSession(session, { conversationId: session.conversationId });

    expect(parentHandlerSpy).toHaveBeenCalled();
    expect(attachIncomingTrackToElementSpy).toHaveBeenCalledWith(incomingTrack, { videoElement: video, audioElement: audio });
    expect(session._outputAudioElement).toBe(audio);
  });

  describe('recording consent', () => {
    beforeEach(() => {
      mockSdk._config.defaults!.audioElement = document.createElement('audio');
      mockSdk._config.defaults!.videoElement = document.createElement('video');
      jest.spyOn(session.pc, 'getReceivers').mockReturnValue([{ track: {} }] as any);
      jest.spyOn(handler as any, 'log').mockReturnValue(undefined);
    });

    it('should set the held consent on the session before accepting, then clear it', async () => {
      handler.pendingRecordingConsents[session.conversationId] = 'declined';
      let consentAtAccept: unknown;
      parentHandlerSpy.mockImplementation(async (s: any) => { consentAtAccept = s.recordingConsent; return null; });

      await handler.acceptSession(session, { conversationId: session.conversationId });

      expect(consentAtAccept).toBe('declined');
      expect(session.recordingConsent).toBe('declined');
      expect(handler.pendingRecordingConsents[session.conversationId]).toBeUndefined();
    });

    it('should keep the held consent when the accept fails so a retry still sends it', async () => {
      handler.pendingRecordingConsents[session.conversationId] = 'consented';
      parentHandlerSpy.mockRejectedValue(new Error('accept failed'));

      await expect(handler.acceptSession(session, { conversationId: session.conversationId })).rejects.toThrow('accept failed');

      expect(handler.pendingRecordingConsents[session.conversationId]).toBe('consented');
    });

    it('should drop the held consent when the session terminates without being accepted', () => {
      handler.pendingRecordingConsents[session.conversationId] = 'consented';
      jest.spyOn(BaseSessionHandler.prototype, 'onSessionTerminated').mockReturnValue();

      handler.onSessionTerminated(session, { condition: 'success' } as any);

      expect(handler.pendingRecordingConsents[session.conversationId]).toBeUndefined();
    });

    it('should leave recordingConsent unset when none is held', async () => {
      await handler.acceptSession(session, { conversationId: session.conversationId });

      expect(session.recordingConsent).toBeUndefined();
    });
  });

  it('should use provided stream and elements', async () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');
    const stream = new MockStream() as any;

    const incomingTrack = {} as any;
    jest.spyOn(session.pc, 'getReceivers').mockReturnValue([{ track: incomingTrack }] as any);

    session.emit = jest.fn();

    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video, mediaStream: stream });

    expect(addMediaToSessionSpy).toHaveBeenCalledWith(session, stream);
    expect(session._outboundStream).toBe(stream);
    expect(startMediaSpy).not.toHaveBeenCalled();
    expect(parentHandlerSpy).toHaveBeenCalled();
    expect(attachIncomingTrackToElementSpy).toHaveBeenCalledWith(incomingTrack, { videoElement: video, audioElement: audio });
    expect(session.emit).toHaveBeenCalledWith('incomingMedia');
  });

  it('should create media', async () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');
    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });
    expect(session._outboundStream).toBeTruthy();
    expect(parentHandlerSpy).toHaveBeenCalled();
    expect(startMediaSpy).toHaveBeenCalled();
  });

  it('should only create media if there are available devices', async () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');
    const setDevices = (devices: any[]) => mockSdk.media['setDevices'](devices);

    /* with no video devices */
    setDevices([{ kind: 'audioinput' } as any]);
    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });
    expect(startMediaSpy).toHaveBeenCalledWith({ video: false, audio: true, session });

    /* with no audio devices */
    setDevices([{ kind: 'videoinput' } as any]);
    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });
    expect(startMediaSpy).toHaveBeenCalledWith({ video: true, audio: false, session });
  });

  it('should attach tracks later if not available', async () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');

    attachIncomingTrackToElementSpy.mockReturnValue(audio);

    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });
    expect(attachIncomingTrackToElementSpy).not.toHaveBeenCalled();
    expect(parentHandlerSpy).toHaveBeenCalled();
    expect(startMediaSpy).toHaveBeenCalled();

    const incomingTrack = {} as any;

    session.emit('peerTrackAdded', incomingTrack);

    expect(attachIncomingTrackToElementSpy).toHaveBeenCalledWith(incomingTrack, { videoElement: video, audioElement: audio });
    expect(session._outputAudioElement).toBe(audio);
  });

  it('should not attach the _outputAudioElement if it is not of type HTMLAudioElement', async () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');

    attachIncomingTrackToElementSpy.mockReturnValue(video);

    await handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });
    expect(attachIncomingTrackToElementSpy).not.toHaveBeenCalled();
    expect(parentHandlerSpy).toHaveBeenCalled();
    expect(startMediaSpy).toHaveBeenCalled();

    const incomingTrack = {} as any;
    session.emit('peerTrackAdded', incomingTrack);

    expect(attachIncomingTrackToElementSpy).toHaveBeenCalledWith(incomingTrack, { videoElement: video, audioElement: audio });
    expect(session._outputAudioElement).toBe(undefined);
  });
});

describe('remote video release and report', () => {
  const WAIT_MS = 10000;
  let session: VideoMediaSession;
  let audio: HTMLAudioElement;
  let video: HTMLVideoElement;
  let videoTrack: MockTrack;
  let audioTrack: MockTrack;
  let remoteStream: MediaStream;
  let sdkErrors: any[];
  let baseTerminatedSpy: jest.SpyInstance;

  const accept = () => handler.acceptSession(session, { conversationId: session.conversationId, audioElement: audio, videoElement: video });

  const participantsUpdate = (participants: { userId: string, videoMuted?: boolean }[]): IParticipantsUpdate => ({
    conversationId: session.conversationId,
    activeParticipants: participants.map((p, i) => ({ participantId: `p${i}`, communicationId: `c${i}`, purpose: 'user', audioMuted: false, sharingScreen: false, ...p }) as IParticipantUpdate),
    addedParticipants: [],
    removedParticipants: []
  });

  const expireWait = () => {
    jest.advanceTimersByTime(WAIT_MS);
    /* createAndEmitSdkError emits on a setTimeout(0) */
    jest.advanceTimersByTime(1);
  };

  beforeEach(() => {
    jest.useFakeTimers();
    mockSdk._config.jwt = 'jwt-to-skip-the-conversation-fetch';
    mockSdk._config.defaults!.audioVolume = 100;

    jest.spyOn(BaseSessionHandler.prototype, 'acceptSession').mockResolvedValue(null);
    jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();
    jest.spyOn(handler, 'setInitialMuteStates').mockResolvedValue();
    jest.spyOn(handler, 'setupTransceivers').mockReturnValue();
    jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(new MockStream() as any);
    baseTerminatedSpy = jest.spyOn(BaseSessionHandler.prototype, 'onSessionTerminated').mockReturnValue();

    remoteStream = { id: 'remote-video-stream' } as any;
    jest.spyOn(mediaUtils, 'createNewStreamWithTrack').mockImplementation((track: any) => (track.kind === 'video' ? remoteStream : { id: 'remote-audio-stream' }) as any);

    session = new MockSession() as any;
    audio = document.createElement('audio');
    video = document.createElement('video');
    videoTrack = new MockTrack();
    videoTrack.kind = 'video';
    audioTrack = new MockTrack();
    audioTrack.kind = 'audio';
    jest.spyOn(session.pc, 'getReceivers').mockReturnValue([{ track: audioTrack }, { track: videoTrack }] as any);

    sdkErrors = [];
    mockSdk.on('sdkError', (error) => sdkErrors.push(error));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('release on termination', () => {
    it('should clear the video element when it still holds this session\'s stream', async () => {
      await accept();
      expect(video.srcObject).toBe(remoteStream);

      handler.onSessionTerminated(session, { condition: 'success' } as any);

      expect(video.srcObject).toBeNull();
      expect(audio.srcObject).toEqual({ id: 'remote-audio-stream' });
    });

    it('should not clear the video element when it holds another stream', async () => {
      await accept();
      const otherStream = { id: 'next-session' } as any;
      video.srcObject = otherStream;

      handler.onSessionTerminated(session, { condition: 'success' } as any);

      expect(video.srcObject).toBe(otherStream);
    });

    it('should leave the element alone when no video was attached', async () => {
      (session.pc.getReceivers as jest.Mock).mockReturnValue([]);
      await accept();

      handler.onSessionTerminated(session, { condition: 'success' } as any);

      expect(video.srcObject).toBeUndefined();
    });

    it('should call the base termination handler', async () => {
      await accept();
      const reason = { condition: 'success' } as any;

      handler.onSessionTerminated(session, reason);

      expect(baseTerminatedSpy).toHaveBeenCalledWith(session, reason);
    });

    it('should not report after the session terminates before the wait', async () => {
      await accept();
      handler.onSessionTerminated(session, { condition: 'success' } as any);

      expireWait();

      expect(sdkErrors).toEqual([]);
    });
  });

  describe('report when remote video is not received', () => {
    it('should report once when the wait elapses with a remote camera on', async () => {
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId, videoMuted: false }, { userId: 'customer', videoMuted: false }]);

      expireWait();
      jest.advanceTimersByTime(WAIT_MS * 3);

      expect(sdkErrors.length).toBe(1);
      expect(sdkErrors[0].type).toBe(SdkErrorTypes.session);
      expect(sdkErrors[0].message).toBe('Remote video was not received');
      expect(sdkErrors[0].details).toEqual({ conversationId: session.conversationId, sessionId: session.id });
    });

    it('should not report before the wait elapses', async () => {
      await accept();

      jest.advanceTimersByTime(WAIT_MS - 1);

      expect(sdkErrors).toEqual([]);
    });

    it('should report when there is no participant state', async () => {
      await accept();

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should report when the local participant is not found but a remote camera is on', async () => {
      session.pcParticipant = null;
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId: 'customer', videoMuted: false }]);

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should report when no video track was attached', async () => {
      (session.pc.getReceivers as jest.Mock).mockReturnValue([]);
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId: 'customer', videoMuted: false }]);

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should report when the element played a different stream', async () => {
      await accept();
      video.srcObject = { id: 'app-stream' } as any;
      video.dispatchEvent(new Event('playing'));

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should report when a remote participant\'s camera state is missing', async () => {
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId: 'customer', videoMuted: undefined }]);

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should report for a guest without a user id even when every listed camera is off', async () => {
      mockSdk._personDetails = {} as any;
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId: 'customer', videoMuted: true }]);

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should not report for a guest when the conversation has no active video participants', async () => {
      mockSdk._personDetails = {} as any;
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([]);

      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should not report when every remote camera is off', async () => {
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId, videoMuted: false }, { userId: 'customer', videoMuted: true }]);

      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should not report when only the local participant is listed', async () => {
      session.pcParticipant = null;
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId, videoMuted: false }]);

      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should not report when the conversation has no active video participants', async () => {
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([]);

      expireWait();

      expect(sdkErrors).toEqual([]);
    });
  });

  describe('failed or ended acceptance', () => {
    it.each([
      ['the session accept', () => jest.spyOn(BaseSessionHandler.prototype, 'acceptSession').mockRejectedValue(new Error('accept failed'))],
      ['the initial mute', () => jest.spyOn(handler, 'setInitialMuteStates').mockRejectedValue(new Error('accept failed'))],
      ['attaching media', () => jest.spyOn(handler, 'attachIncomingTrackToElement').mockImplementation(() => { throw new Error('accept failed'); })]
    ])('should stop watching and rethrow when %s fails', async (_label, fail) => {
      fail();
      const removeSpy = jest.spyOn(video, 'removeEventListener');

      await expect(accept()).rejects.toThrow('accept failed');
      expireWait();

      expect(removeSpy).toHaveBeenCalledWith('playing', expect.any(Function));
      expect(session._remoteVideoWatch).toBeUndefined();
      expect(sdkErrors).toEqual([]);
    });

    it('should report after an accept that finishes after the wait elapsed', async () => {
      let resolveAccept: () => void;
      jest.spyOn(BaseSessionHandler.prototype, 'acceptSession').mockReturnValue(new Promise<void>(resolve => { resolveAccept = resolve; }));

      const accepting = accept();
      await jest.advanceTimersByTimeAsync(0);
      expireWait();
      expect(sdkErrors).toEqual([]);

      resolveAccept();
      await accepting;
      jest.advanceTimersByTime(1);

      expect(sdkErrors.length).toBe(1);
      expect(sdkErrors[0].message).toBe('Remote video was not received');
      expect(session._remoteVideoWatch).toBeUndefined();
    });

    it('should not report when the accept fails after the wait elapsed', async () => {
      let rejectAccept: (err: Error) => void;
      jest.spyOn(BaseSessionHandler.prototype, 'acceptSession').mockReturnValue(new Promise<void>((_resolve, reject) => { rejectAccept = reject; }));

      const accepting = accept();
      await jest.advanceTimersByTimeAsync(0);
      expireWait();
      rejectAccept(new Error('accept failed'));

      await expect(accepting).rejects.toThrow('accept failed');
      expireWait();

      expect(session._remoteVideoWatch).toBeUndefined();
      expect(sdkErrors).toEqual([]);
    });

    it('should not start watching when the session ends while media is pending', async () => {
      let resolveMedia: (stream: any) => void;
      (mockSdk.media.startMedia as jest.Mock).mockReturnValue(new Promise(resolve => { resolveMedia = resolve; }));
      const addListenerSpy = jest.spyOn(video, 'addEventListener');

      const accepting = accept();
      handler.onSessionTerminated(session, { condition: 'success' } as any);
      resolveMedia(new MockStream());
      await accepting;
      expireWait();

      expect(addListenerSpy).not.toHaveBeenCalled();
      expect(session._remoteVideoWatch).toBeUndefined();
      expect(sdkErrors).toEqual([]);
      expect(video.srcObject).toBeFalsy();
    });
  });

  describe('no report when remote video plays', () => {
    it('should not report when the element plays this session\'s stream', async () => {
      await accept();
      video.dispatchEvent(new Event('playing'));

      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should not report when playing fires while the stream is being attached', async () => {
      let current: any;
      Object.defineProperty(video, 'srcObject', {
        configurable: true,
        get: () => current,
        set: (value) => {
          current = value;
          video.dispatchEvent(new Event('playing'));
        }
      });

      await accept();
      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should not report when the element is already playing at the end of the wait', async () => {
      await accept();
      Object.defineProperty(video, 'paused', { configurable: true, get: () => false });
      Object.defineProperty(video, 'readyState', { configurable: true, get: () => HTMLMediaElement.HAVE_ENOUGH_DATA });

      expireWait();

      expect(sdkErrors).toEqual([]);
    });

    it('should report when the element holds the stream but is paused at the end of the wait', async () => {
      await accept();
      Object.defineProperty(video, 'readyState', { configurable: true, get: () => HTMLMediaElement.HAVE_ENOUGH_DATA });

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });

    it('should stop watching once a late video track plays', async () => {
      (session.pc.getReceivers as jest.Mock).mockReturnValue([]);
      const removeSpy = jest.spyOn(video, 'removeEventListener');
      await accept();

      session.emit('peerTrackAdded', videoTrack as any);
      video.dispatchEvent(new Event('playing'));

      expect(removeSpy).toHaveBeenCalledWith('playing', expect.any(Function));
      expireWait();
      expect(sdkErrors).toEqual([]);
    });

    it('should not attach a late video track after the session ends', async () => {
      (session.pc.getReceivers as jest.Mock).mockReturnValue([]);
      const attachSpy = jest.spyOn(handler, 'attachIncomingTrackToElement');
      await accept();

      handler.onSessionTerminated(session, { condition: 'success' } as any);
      session.emit('peerTrackAdded', videoTrack as any);

      expect(attachSpy).not.toHaveBeenCalled();
      expect(video.srcObject).toBeFalsy();
      expireWait();
      expect(sdkErrors).toEqual([]);
    });

    it('should replace an earlier watch for the same session', async () => {
      await accept();
      await accept();
      session._lastParticipantsUpdate = participantsUpdate([{ userId: 'customer', videoMuted: false }]);

      expireWait();

      expect(sdkErrors.length).toBe(1);
    });
  });
});

describe('checkInitialConversationParticipants', () => {
  let handleConversationUpdateForSessionSpy: jest.SpyInstance;
  let fetchConversationStateFromApiSpy: jest.SpyInstance;

  beforeEach(() => {
    handleConversationUpdateForSessionSpy = jest.spyOn(handler, 'handleConversationUpdateForSession').mockImplementation();
    fetchConversationStateFromApiSpy = jest.spyOn(handler, 'fetchConversationStateFromApi').mockResolvedValue({} as any);
  });

  it('should do nothing if pcParticipant is present', async () => {
    const session = new MockSession();
    session.pcParticipant = {} as any;

    await handler.checkInitialConversationParticipants(session as any);

    expect(fetchConversationStateFromApiSpy).not.toHaveBeenCalled();
    expect(handleConversationUpdateForSessionSpy).not.toHaveBeenCalled();
  });

  it('should do nothing if pcParticipant is present after fetching conversation from API', async () => {
    const session = new MockSession();

    const promise = handler.checkInitialConversationParticipants(session as any);

    /* simulate receiving update before fetch completes */
    session.pcParticipant = {} as any;
    await promise;

    expect(fetchConversationStateFromApiSpy).toHaveBeenCalledWith(session.conversationId);
    expect(handleConversationUpdateForSessionSpy).not.toHaveBeenCalled();
  });

  it('should fetch conversation from API and pass on to emit event', async () => {
    const session = new MockSession();
    const returnedUpdate = new ConversationUpdate({ id: session.conversationId });
    fetchConversationStateFromApiSpy.mockResolvedValue(returnedUpdate);

    await handler.checkInitialConversationParticipants(session as any);

    expect(fetchConversationStateFromApiSpy).toHaveBeenCalledWith(session.conversationId);
    expect(handleConversationUpdateForSessionSpy).toHaveBeenCalledWith(returnedUpdate, session);
  });
});

describe('setInitialMuteStates', () => {
  let session: IExtendedMediaSession;
  let audioSender;
  let videoSender;
  beforeEach(() => {
    session = new MockSession() as any;
    audioSender = { track: { kind: 'audio', enabled: true } };
    videoSender = { track: { kind: 'video', enabled: true } };
  });

  it('should mute video', async () => {
    session.pc.getSenders = jest.fn().mockReturnValue([audioSender, videoSender]);
    videoSender.track.enabled = false;

    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'video');

    (session.mute as jest.Mock).mockReset();

    videoSender.track = null;
    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'video');

    (session.mute as jest.Mock).mockReset();

    (session.pc.getSenders as jest.Mock).mockReturnValue([audioSender]);
    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'video');
  });

  it('should mute audio', async () => {
    session.pc.getSenders = jest.fn().mockReturnValue([audioSender, videoSender]);
    audioSender.track.enabled = false;

    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'audio');

    (session.mute as jest.Mock).mockReset();

    audioSender.track = null;
    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'audio');

    (session.mute as jest.Mock).mockReset();

    (session.pc.getSenders as jest.Mock).mockReturnValue([videoSender]);
    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(1);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'audio');
  });

  it('should mute audio and video', async () => {
    session.pc.getSenders = jest.fn().mockReturnValue([audioSender, videoSender]);
    audioSender.track.enabled = false;
    videoSender.track.enabled = false;

    await handler.setInitialMuteStates(session);

    expect(session.mute).toHaveBeenCalledTimes(2);
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'audio');
    expect(session.mute).toHaveBeenCalledWith(mockSdk._personDetails.id, 'video');
  });

  it('should not mute audio or video', async () => {
    session.pc.getSenders = jest.fn().mockReturnValue([audioSender, videoSender]);
    await handler.setInitialMuteStates(session);
    expect(session.mute).not.toHaveBeenCalled();
  });
});

describe('setupTransceivers', () => {
  let session: IExtendedMediaSession;
  let addTransceiverSpy: jest.Mock;
  let getTransceiversSpy: jest.Mock;
  let videoTransceiver: RTCRtpTransceiver;
  let audioTransceiver: RTCRtpTransceiver;

  beforeEach(() => {
    addTransceiverSpy = jest.fn();
    getTransceiversSpy = jest.fn();

    session = new MockSession() as any;
    session.pc = {
      addTransceiver: addTransceiverSpy,
      getTransceivers: getTransceiversSpy
    } as any;

    videoTransceiver = {
      sender: null,
      receiver: {
        track: {
          kind: 'video'
        }
      }
    } as any;

    audioTransceiver = {
      sender: null,
      receiver: {
        track: {
          kind: 'audio'
        }
      }
    } as any;
  });

  it('should do nothing if addTransceiver does not exist', () => {
    delete (session.pc as any).addTransceiver;

    handler.setupTransceivers(session);

    expect(getTransceiversSpy).not.toHaveBeenCalled();
  });

  it('should do nothing if video and audio transceivers already exist', () => {
    getTransceiversSpy.mockReturnValue([videoTransceiver, audioTransceiver]);
    handler.setupTransceivers(session);

    expect(addTransceiverSpy).not.toHaveBeenCalled();
  });

  it('should add video transceiver', () => {
    getTransceiversSpy.mockReturnValue([audioTransceiver]);
    handler.setupTransceivers(session);

    expect(addTransceiverSpy).toHaveBeenCalledWith('video', { direction: 'sendrecv' });
    expect(addTransceiverSpy).toHaveReturnedTimes(1);
  });

  it('should add audio transceiver', () => {
    getTransceiversSpy.mockReturnValue([videoTransceiver]);
    handler.setupTransceivers(session);

    expect(addTransceiverSpy).toHaveBeenCalledWith('audio', { direction: 'sendrecv' });
    expect(addTransceiverSpy).toHaveReturnedTimes(1);
  });
});

describe('endSession', () => {
  it('should end session and stop all tracks', async () => {
    const baseSpy = jest.spyOn(BaseSessionHandler.prototype, 'endSession').mockResolvedValue();

    const session = new MockSession() as any;

    const track1 = new MockTrack();
    const track2 = new MockTrack();

    session.pc.getSenders = () => [{ track: track1 }, { track: track2 }, { track: null }];

    await handler.endSession(session.conversationId, session);

    expect(baseSpy).toHaveBeenCalled();
    expect(mockSdk._streamingConnection.notifications.unsubscribe).toHaveBeenCalled();
    expect(track1.stop).toHaveBeenCalled();
    expect(track2.stop).toHaveBeenCalled();
  });
});

describe('setVideoMute', () => {
  let session: VideoMediaSession;

  beforeEach(() => {
    jest.spyOn(handler, 'removeMediaFromSession').mockResolvedValue();
    (window as any).MediaStream = jest.fn();
    session = new MockSession() as any;
  });

  it('mute: should not stop screen tracks', async () => {
    session._screenShareStream = new MockStream({ video: true }) as any;
    const track = session._screenShareStream!.getTracks()[0];
    const outbound = new MockStream();
    outbound._tracks = [new MockTrack('audio')];
    session._outboundStream = outbound as any;

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([
      { track }
    ] as any);

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: true });

    expect(track.stop).not.toHaveBeenCalled();
    expect(mockSdk.logger.warn).toHaveBeenCalledWith(expect.stringContaining('Unable to find outbound camera'), expect.any(Object), undefined);
  });

  it('mute: should do nothing if there are no video tracks to mute', async () => {
    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);

    const outbound = new MockStream();
    outbound._tracks = [new MockTrack('audio')];
    session._outboundStream = outbound as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: true });

    expect(mockSdk.logger.warn).toHaveBeenCalledWith(expect.stringContaining('Unable to find outbound camera'), expect.any(Object), undefined);
  });

  it('unmute: should do nothing if there are already video tracks', async () => {
    const track = new MockTrack() as any;
    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);

    const outbound = new MockStream();
    outbound._tracks = [new MockTrack('audio')];
    session._outboundStream = {
      addTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([track])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: false });

    expect(mockSdk.logger.debug).toHaveBeenCalledWith(expect.stringContaining('Cannot unmute, a video track already exists'), expect.any(Object), undefined);
  });

  it('mute: should mute video track when there is no screen track and remove track from outboundStream', async () => {
    const track = new MockTrack() as any;

    const outbound = new MockStream();
    jest.spyOn(outbound, 'removeTrack');
    outbound._tracks = [track];
    session._outboundStream = outbound as any;

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([
      { track }
    ] as any);

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: true });

    expect(track.stop).toHaveBeenCalled();
    expect(outbound.removeTrack).toHaveBeenCalledWith(track);
    expect(handler.removeMediaFromSession).toHaveBeenCalled();
    expect(session.mute).toHaveBeenCalledWith(userId, 'video');
    expect(session.videoMuted).toBeTruthy();
  });

  it('mute: should end track even if there is no sender', async () => {
    const track = new MockTrack() as any;

    const outbound = new MockStream();
    jest.spyOn(outbound, 'removeTrack');
    outbound._tracks = [track];
    session._outboundStream = outbound as any;

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: true });

    expect(track.stop).toHaveBeenCalled();
    expect(outbound.removeTrack).toHaveBeenCalledWith(track);
    expect(handler.removeMediaFromSession).not.toHaveBeenCalled();
    expect(session.mute).toHaveBeenCalledWith(userId, 'video');
    expect(session.videoMuted).toBeTruthy();
  });

  it('mute: should respect skipServerUpdate param', async () => {
    const track = new MockTrack() as any;
    jest.spyOn(mockSessionManager, 'getAllActiveSessions').mockReturnValue([{ id: session.id } as IExtendedMediaSession ]);

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([
      { track }
    ] as any);

    session._outboundStream = {
      removeTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([track])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: true }, true);

    expect(track.stop).toHaveBeenCalled();
    expect(handler.removeMediaFromSession).toHaveBeenCalled();
    expect(session.mute).not.toHaveBeenCalled();
    expect(session.videoMuted).toBeTruthy();
  });

  it('unmute: should respect skipServerUpdate param', async () => {
    const stream = new MockStream(true);
    const spy = jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(stream as any);
    jest.spyOn(mockSessionManager, 'getAllActiveSessions').mockReturnValue([{ id: session.id } as IExtendedMediaSession ]);
    jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();

    session._outboundStream = {
      addTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: false }, true);

    expect(spy).toHaveBeenCalled();
    expect(session.unmute).not.toHaveBeenCalled();
    expect(session.mute).not.toHaveBeenCalled();
    expect(session.videoMuted).toBeFalsy();
  });

  it('unmute: should add new media to session', async () => {
    const stream = new MockStream(true);
    const spy = jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(stream as any);
    jest.spyOn(mockSessionManager, 'getAllActiveSessions').mockReturnValue([{ id: session.id } as IExtendedMediaSession ]);
    jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();

    session._outboundStream = {
      addTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: false });

    expect(spy).toHaveBeenCalledWith({ video: true, session });
    expect(session._outboundStream!.addTrack).toHaveBeenCalledWith(stream.getTracks()[0]);
    expect(session.unmute).toHaveBeenCalledWith(userId, 'video');
    expect(session.mute).not.toHaveBeenCalled();
    expect(session.videoMuted).toBeFalsy();
  });

  it('unmute: should use unmuteDeviceId to request media', async () => {
    const unmuteDeviceId = 'device-id';
    const stream = new MockStream(true);
    const spy = jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(stream as any);
    jest.spyOn(mockSessionManager, 'getAllActiveSessions').mockReturnValue([{ id: session.id } as IExtendedMediaSession ]);
    jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();

    session._outboundStream = {
      addTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: false, unmuteDeviceId });

    expect(spy).toHaveBeenCalledWith({ video: unmuteDeviceId, session });
    expect(session._outboundStream!.addTrack).toHaveBeenCalledWith(stream.getTracks()[0]);
    expect(session.unmute).toHaveBeenCalledWith(userId, 'video');
    expect(session.mute).not.toHaveBeenCalled();
    expect(session.videoMuted).toBeFalsy();
  });

  it('unmute: should not call unmute on the session and call addTrack on outbound stream; instead it stops the media on the track if the session has ended since starting media', async () => {
    const unmuteDeviceId = 'device-id';
    const stream = new MockStream(true);
    const spy = jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(stream as any);
    jest.spyOn(handler, 'addMediaToSession').mockResolvedValue();

    session._outboundStream = {
      addTrack: jest.fn(),
      getVideoTracks: jest.fn().mockReturnValue([])
    } as any;

    await handler.setVideoMute(session, { conversationId: session.conversationId, mute: false, unmuteDeviceId }, true);

    expect(spy).toHaveBeenCalledWith({ video: unmuteDeviceId, session });
    expect(session._outboundStream!.addTrack).not.toHaveBeenCalled();
    expect(session.unmute).not.toHaveBeenCalled();
    expect(stream.getVideoTracks()[0].stop).toHaveBeenCalled();
  });
});

describe('setAudioMute', () => {
  let session: IExtendedMediaSession;

  beforeEach(() => {
    jest.spyOn(handler, 'removeMediaFromSession').mockResolvedValue();
    session = new MockSession() as any;
  });

  it('should mute audio', async () => {
    const track = new MockTrack() as any;
    track.enabled = true;

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([
      { track }
    ] as any);

    await handler.setAudioMute(session, { conversationId: session.conversationId, mute: true });

    expect(session.mute).toHaveBeenCalledWith(userId, 'audio');
    expect(session.audioMuted).toBeTruthy();
    expect(track.enabled).toBeFalsy();
  });

  it('should update local state but not server if there is no media to mute', async () => {
    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);

    await handler.setAudioMute(session, { conversationId: session.conversationId, mute: true });

    expect(session.mute).not.toHaveBeenCalled();
    expect(session.audioMuted).toBeTruthy();
  });

  it('should unmute audio', async () => {
    const track = new MockTrack() as any;
    track.enabled = false;

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([
      { track }
    ] as any);

    jest.spyOn(mockSdk.media, 'startMedia');

    await handler.setAudioMute(session, { conversationId: session.conversationId, mute: false });

    expect(mockSdk.media.startMedia).not.toHaveBeenCalled();
    expect(session.unmute).toHaveBeenCalledWith(userId, 'audio');
    expect(session.audioMuted).toBeFalsy();
    expect(track.enabled).toBeTruthy();
  });

  it('should create media when unmuting if audio does not exist', async () => {
    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);

    const track = {};
    const media = { getAudioTracks: jest.fn().mockReturnValue([track]) } as any;
    jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(media);
    jest.spyOn(handler, 'addReplaceTrackToSession').mockResolvedValue();

    await handler.setAudioMute(session, { conversationId: session.conversationId, mute: false });

    expect(mockSdk.media.startMedia).toHaveBeenCalledWith({ audio: true, session });
    expect(handler.addReplaceTrackToSession).toHaveBeenCalledWith(session, track);
    expect(session.unmute).toHaveBeenCalledWith(userId, 'audio');
    expect(session.audioMuted).toBeFalsy();
  });

  it('should create media with passed in unmuteDeviceId when unmuting if audio does not exist', async () => {
    const unmuteDeviceId = 'device-id';

    jest.spyOn(handler, 'getSendersByTrackType').mockReturnValue([] as any);
    const track = {};
    const media = { getAudioTracks: jest.fn().mockReturnValue([track]) } as any;
    jest.spyOn(mockSdk.media, 'startMedia').mockResolvedValue(media);
    jest.spyOn(handler, 'addReplaceTrackToSession').mockResolvedValue();

    await handler.setAudioMute(session, { conversationId: session.conversationId, mute: false, unmuteDeviceId });

    expect(mockSdk.media.startMedia).toHaveBeenCalledWith({ audio: unmuteDeviceId, session });
    expect(handler.addReplaceTrackToSession).toHaveBeenCalledWith(session, track);
    expect(mockSdk.updateOutgoingMedia).toHaveBeenCalledWith({ audioDeviceId: unmuteDeviceId });
    expect(session.unmute).toHaveBeenCalledWith(userId, 'audio');
    expect(session.audioMuted).toBeFalsy();
  });
});

describe('getSendersByTrackType', () => {
  it('should only return senders with a track and matching the track type', () => {
    const track1 = { track: { kind: 'audio' } };
    const track2 = { track: { kind: 'audio' } };
    const session = new MockSession();
    (session.pc as any).getSenders = () => [
      track1,
      { track: null },
      { track: { kind: 'video' } },
      { track: null },
      track2
    ];

    const senders = handler.getSendersByTrackType(session as any, 'audio');

    expect(senders.length).toBe(2);
    expect(senders).toContain(track1);
    expect(senders).toContain(track2);
  });
});

describe('startScreenShare', () => {
  let displayMediaSpy: jest.SpyInstance<Promise<MediaStream>>;
  let videoMuteSpy: jest.SpyInstance<Promise<void>>;
  let addReplaceTrackToSession: jest.SpyInstance<Promise<any>>;
  let session: VideoMediaSession;

  beforeEach(() => {
    displayMediaSpy = jest.spyOn(mockSdk.media, 'startDisplayMedia').mockResolvedValue(new MockStream({ video: true }) as any);
    videoMuteSpy = jest.spyOn(handler, 'setVideoMute').mockResolvedValue();
    addReplaceTrackToSession = jest.spyOn(handler, 'addReplaceTrackToSession').mockResolvedValue();
    session = new MockSession() as any;
  });

  it('should start media and mute video if it is not already muted', async () => {
    await handler.startScreenShare(session);

    expect(displayMediaSpy).toHaveBeenCalled();
    expect(videoMuteSpy).toHaveBeenCalled();
    expect(addReplaceTrackToSession).toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStart).toHaveBeenCalled();
  });

  it('should not mute video if already muted', async () => {
    session.videoMuted = true;
    await handler.startScreenShare(session);

    expect(displayMediaSpy).toHaveBeenCalled();
    expect(videoMuteSpy).not.toHaveBeenCalled();
    expect(addReplaceTrackToSession).toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStart).toHaveBeenCalled();
  });

  it('should throw if screen share failed to start', async () => {
    const error = new Error('fake');
    displayMediaSpy.mockRejectedValue(error);

    await expect(handler.startScreenShare(session)).rejects.toThrowError(/Failed to start screen share/);
  });

  it('should log message if rejected and no error', async () => {
    displayMediaSpy.mockRejectedValue(null);
    const logSpy = jest.spyOn(mockSdk.logger, 'info');

    await handler.startScreenShare(session);

    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('screen selection cancelled'), {
      conversationId: session.conversationId,
      sessionId: session.id
    }, undefined);
  });
});

describe('stopScreenShare', () => {
  let videoMuteSpy;
  let removeMediaSpy;
  let session;

  beforeEach(() => {
    videoMuteSpy = jest.spyOn(handler, 'setVideoMute').mockResolvedValue();
    removeMediaSpy = jest.spyOn(handler, 'removeMediaFromSession').mockResolvedValue();
    session = new MockSession();
  });

  it('should do nothing if there is no screenshare stream', async () => {
    session._screenShareStream = null;

    await handler.stopScreenShare(session);

    expect(videoMuteSpy).not.toHaveBeenCalled();
    expect(removeMediaSpy).not.toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStop).not.toHaveBeenCalled();
  });

  it('should stop screen share tracks and unmute video if resurrectVideoOnScreenShareEnd', async () => {
    session._resurrectVideoOnScreenShareEnd = true;
    session._screenShareStream = new MockStream({ video: true });

    await handler.stopScreenShare(session);

    expect(videoMuteSpy).toHaveBeenCalled();
    expect(session._screenShareStream._tracks[0].stop).toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStop).toHaveBeenCalled();
  });

  it('should not unmute video if not resurrect', async () => {
    session.resurrectVideoOnScreenShareEnd = false;
    session._screenShareStream = new MockStream({ video: true });

    const replaceSpy = jest.fn();
    jest.spyOn(session.pc, 'getSenders').mockReturnValue([{ track: session._screenShareStream._tracks[0], replaceTrack: replaceSpy }]);

    await handler.stopScreenShare(session);

    expect(videoMuteSpy).not.toHaveBeenCalled();
    expect(session._screenShareStream._tracks[0].stop).toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStop).toHaveBeenCalled();
  });

  it('should toggle off of screen share AND keep video unmuted if something goes wrong when fetching device media', async () => {
    videoMuteSpy = jest.spyOn(handler, 'setVideoMute').mockRejectedValueOnce({ message: 'Could not start video source' }).mockResolvedValueOnce();
    session._resurrectVideoOnScreenShareEnd = true;
    session._screenShareStream = new MockStream({ video: true });

    await handler.stopScreenShare(session);

    expect(videoMuteSpy).toHaveBeenNthCalledWith(1, session, { conversationId: session.conversationId, mute: false }, true);
    expect(videoMuteSpy).toHaveBeenNthCalledWith(2, session, { conversationId: session.conversationId, mute: true }, false);
    expect(session._screenShareStream._tracks[0].stop).toHaveBeenCalled();
    expect(mockSessionManager.webrtcSessions.notifyScreenShareStop).toHaveBeenCalled();
    jest.resetAllMocks();
  });
});

describe('attachIncomingTrackToElement', () => {
  it('should attach to audio element', () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');

    const track = new MockTrack();
    track.kind = 'audio';
    const fakeStream = {};
    jest.spyOn(mediaUtils, 'createNewStreamWithTrack').mockReturnValue(fakeStream as any);

    handler.attachIncomingTrackToElement(track as any, { audioElement: audio, volume: 45, videoElement: video });

    expect(audio.srcObject).toBe(fakeStream);
    expect(video.srcObject).toBeUndefined();
    expect(audio.autoplay).toBeTruthy();
    expect(audio.muted).toBeFalsy();
  });

  it('should attach to video element', () => {
    const audio = document.createElement('audio');
    const video = document.createElement('video');

    const track = new MockTrack();
    track.kind = 'video';
    const fakeStream = {};
    jest.spyOn(mediaUtils, 'createNewStreamWithTrack').mockReturnValue(fakeStream as any);

    handler.attachIncomingTrackToElement(track as any, { audioElement: audio, volume: 44, videoElement: video });

    expect(video.srcObject).toBe(fakeStream);
    expect(audio.srcObject).toBeUndefined();
    expect(video.autoplay).toBeTruthy();
    expect(video.muted).toBeTruthy();
  });
});

describe('pinParticipantVideo', () => {
  let videoMuteSpy;
  let removeMediaSpy;
  let session;
  let localParticipant: IConversationParticipant;

  beforeEach(() => {
    videoMuteSpy = jest.spyOn(handler, 'setVideoMute').mockResolvedValue();
    removeMediaSpy = jest.spyOn(handler, 'removeMediaFromSession').mockResolvedValue();
    session = new MockSession();
    localParticipant = {
      address: null as any,
      confined: null as any,
      direction: null as any,
      id: globalThis.crypto.randomUUID(),
      state: CommunicationStates.connected,
      purpose: 'user',
      userId: globalThis.crypto.randomUUID(),
      muted: false,
      videoMuted: false
    };
  });

  it('should throw if no local participant', async () => {
    await expect(handler.pinParticipantVideo(session, '123')).rejects.toThrowError(/Unable to pin participant video/);
  });

  it('should throw if request fails', async () => {
    const errorSpy = jest.spyOn(utils, 'createAndEmitSdkError');
    const fakeErr = { message: 'someError' };
    jest.spyOn(utils, 'requestApi').mockRejectedValue(fakeErr);

    const eventSpy = jest.fn();
    session.on('pinnedParticipant', eventSpy);
    session.pcParticipant = { id: 'fake' };
    const targetParticipcant = '123jid';
    await expect(handler.pinParticipantVideo(session, targetParticipcant)).rejects.toThrowError();

    expect(eventSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(SdkErrorTypes.session, 'Request to pin video failed', {
      conversationId: session.conversationId,
      sessionId: session.id,
      error: fakeErr
    });
  });

  it('should pin participant', async () => {
    const targetParticipcant = '123jid';
    session.pcParticipant = localParticipant;
    jest.spyOn(utils, 'requestApi').mockResolvedValue({});
    const eventSpy = jest.fn();
    session.on('pinnedParticipant', eventSpy);
    await handler.pinParticipantVideo(session, targetParticipcant);

    const expectedParams = {
      data: JSON.stringify({ targetParticipantId: targetParticipcant, streamType: 'video' }),
      method: 'post'
    };
    expect(utils.requestApi).toHaveBeenCalledWith(expect.anything(), expectedParams);
    expect(eventSpy).toHaveBeenCalledWith({ participantId: targetParticipcant });
  });

  it('should unpin participant', async () => {
    session.pcParticipant = localParticipant;
    jest.spyOn(utils, 'requestApi').mockResolvedValue({});
    const eventSpy = jest.fn();
    session.on('pinnedParticipant', eventSpy);
    await handler.pinParticipantVideo(session, undefined);

    const expectedParams = {
      method: 'delete'
    };
    expect(utils.requestApi).toHaveBeenCalledWith(expect.anything(), expectedParams);
    expect(eventSpy).toHaveBeenCalledWith({ participantId: null });
  });
});

describe('getTrackIdFromSdp()', () => {
  it('should return `undefined` for bad sdps', () => {
    let sdp: string;
    /* no sdp */
    expect(handler.getTrackIdFromSdp(sdp!, 'audio')).toBe(undefined);

    /* no delimiters */
    sdp = 'v=0';
    expect(handler.getTrackIdFromSdp(sdp, 'audio')).toBe(undefined);

    /* no requested media type */
    sdp = `v=0
m=video 1 UDP/TLS/RTP/SAVPF 96
a=msid:cbf2ec37-5e50-4ac4-9ae7-1d1dc4508071 19d58781-f708-4945-be91-2758052273bd`;
    expect(handler.getTrackIdFromSdp(sdp, 'audio')).toBe(undefined);

    /* no msid */
    sdp = `v=0
m=audio 1 UDP/TLS/RTP/SAVPF 96`;
    expect(handler.getTrackIdFromSdp(sdp, 'audio')).toBe(undefined);

    /* no track */
    sdp = `v=0
m=audio 1 UDP/TLS/RTP/SAVPF 96
a=msid:cbf2ec37-5e50-4ac4-9ae7-1d1dc4508071`;
    expect(handler.getTrackIdFromSdp(sdp, 'audio')).toBe(undefined);
  });

  it('should return the trackId for a given media type', () => {
    const trackId = '19d58781-f708-4945-be91-2758052273bd';
    const sdp = `v=0
m=audio 1 UDP/TLS/RTP/SAVPF 96
a=msid:cbf2ec37-5e50-4ac4-9ae7-1d1dc4508071 ${trackId} `; /* should trim this blank space */
    expect(handler.getTrackIdFromSdp(sdp, 'audio')).toBe(trackId);
  });
});

describe('handleDataChannelMessage', () => {
  it('should call handleMemberStatusMessage', () => {
    const spy = handler.handleMemberStatusMessage = jest.fn();

    const message: JsonRpcMessage = {
      jsonrpc: 'v2',
      method: 'member.notify.status',
      params: {
        speakers: []
      }
    };

    handler.handleDataChannelMessage({} as any, message);

    expect(spy).toHaveBeenCalled();
  });

  it('should log a warning if there is no message handler', () => {
    const spy = handler.handleMemberStatusMessage = jest.fn();
    const logSpy = jest.spyOn(handler as any, 'log');
    const message: JsonRpcMessage = {
      jsonrpc: 'v2',
      method: 'myDummyMessage',
      params: {
      }
    };

    handler.handleDataChannelMessage({} as any, message);

    expect(spy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith('warn', 'no handler for data channel message', expect.anything());
  });
});

describe('handleMemberStatusMessage', () => {
  it('should log and emit memberStatusMessage', () => {
    const session: any = {
      emit: jest.fn()
    };
    const spy = session.emit = jest.fn();
    const message: MemberStatusMessage = {
      jsonrpc: 'v2',
      method: 'member.notify.status',
      params: {
        speakers: []
      }
    };

    handler.handleMemberStatusMessage(message, session);
    expect(spy).toHaveBeenCalledWith('memberStatusUpdate', message);
  });
});
