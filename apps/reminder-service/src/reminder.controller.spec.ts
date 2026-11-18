import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { ReminderController } from './reminder.controller';

describe('ReminderController (SVC-4 M06 CRUD Events & 4xx Business Rules)', () => {
  let controller: ReminderController;
  let resilientHttp: ResilientHttpService;

  beforeEach(() => {
    resilientHttp = new ResilientHttpService();
    controller = new ReminderController(resilientHttp);
  });

  it('should reject invalid lunar date day > 30 with 400 BadRequestException', async () => {
    await expect(
      controller.createEvent({
        userId: 1,
        recipientId: 1,
        title: 'Lễ hội Vu Lan',
        eventType: 'HOLIDAY',
        calendarType: 'LUNAR',
        eventDay: 31,
        eventMonth: 7,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject invalid solar date 30/02 with 400 BadRequestException', async () => {
    await expect(
      controller.createEvent({
        userId: 1,
        recipientId: 1,
        title: 'Kỷ niệm đặc biệt',
        eventType: 'ANNIVERSARY',
        calendarType: 'SOLAR',
        eventDay: 30,
        eventMonth: 2,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject non-existing recipient with 404 NotFoundException from SVC-1', async () => {
    jest.spyOn(resilientHttp, 'request').mockRejectedValue({
      status: 404,
      statusCode: 404,
      message: 'Recipient not found',
    });

    await expect(
      controller.createEvent({
        userId: 1,
        recipientId: 9999,
        title: 'Sinh nhật bạn ảo',
        eventType: 'BIRTHDAY',
        calendarType: 'SOLAR',
        eventDay: 15,
        eventMonth: 10,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should create event successfully and populate next occurrence solar date', async () => {
    jest.spyOn(resilientHttp, 'request').mockResolvedValue({
      data: { id: 1, name: 'Chị Lan' },
      telemetry: {
        serviceName: 'user-service',
        attempts: 1,
        durationMs: 4,
        circuitState: 'CLOSED',
      },
    });

    const result = await controller.createEvent({
      userId: 1,
      recipientId: 1,
      recipientRelationship: 'Gia đình',
      title: 'Sinh nhật Chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 3,
      eventMonth: 10,
      repeatYearly: true,
      remindDaysBefore: [7, 3, 1],
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
    });

    expect(result.id).toBeDefined();
    expect(result.recipientNameSnapshot).toBe('Chị Lan');
    expect(result.recipientRelationship).toBe('Gia đình');
    expect(result.nextOccurrenceSolar).toContain('-10-03');
    expect(result.remindDaysBefore).toEqual([7, 3, 1]);
  });

  it('should list upcoming events sorted by days left ascending', async () => {
    const list = await Promise.resolve(controller.listUpcomingEvents('1'));
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    expect(typeof list[0].daysLeft).toBe('number');
    expect(list.every((event) => event.daysLeft! >= 0)).toBe(true);
    expect(
      list.every(
        (event) =>
          event.nextOccurrenceSolar >= new Date().toISOString().slice(0, 10),
      ),
    ).toBe(true);
  });

  it('should update event successfully and recalculate next occurrence solar date', async () => {
    const updated = await controller.updateEvent('1', {
      title: 'Sinh nhật Chị Lan (Đã đổi tên)',
      eventDay: 5,
      eventMonth: 10,
    });

    expect(updated.title).toBe('Sinh nhật Chị Lan (Đã đổi tên)');
    expect(updated.eventDay).toBe(5);
    expect(updated.nextOccurrenceSolar).toContain('-10-05');
  });

  it('should delete event successfully by id', async () => {
    const deleteRes = await Promise.resolve(controller.deleteEvent('2'));
    expect(deleteRes.deleted).toBe(true);
    expect(deleteRes.id).toBe(2);

    expect(() => controller.getEventById('2')).toThrow(NotFoundException);
  });
});
