<?php
// This file is part of Moodle - http://moodle.org/
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <http://www.gnu.org/licenses/>.

namespace local_kursassistent;

use local_kursassistent\external\local_kursassistent_external;

/**
 * Tests for material as file activity, moving activities and the grading hint.
 *
 * @package    local_kursassistent
 * @category   test
 * @copyright  2026 Moodle in Niedersachsen e. V.
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers     \local_kursassistent\manager
 * @covers     \local_kursassistent\statistics
 * @covers     \local_kursassistent\external\local_kursassistent_external::move_activity
 */
final class material_test extends \advanced_testcase {
    /**
     * Creates a draft area with one file for the current user.
     *
     * @return int Draft item id
     */
    private function entwurf_mit_datei(): int {
        global $USER;

        $draftid = file_get_unused_draft_itemid();
        get_file_storage()->create_file_from_string([
            'contextid' => \context_user::instance($USER->id)->id,
            'component' => 'user',
            'filearea' => 'draft',
            'itemid' => $draftid,
            'filepath' => '/',
            'filename' => 'arbeitsblatt.pdf',
        ], 'Inhalt');

        return $draftid;
    }

    /**
     * Material becomes a file activity with its file and, on request, the view completion.
     */
    public function test_material_als_datei_aktivitaet(): void {
        $this->resetAfterTest();
        $this->setAdminUser();
        $course = $this->getDataGenerator()->create_course(['enablecompletion' => 1]);

        $cmid = manager::create_resource_with_file($course->id, 1, $this->entwurf_mit_datei(), '', true);

        $this->assertGreaterThan(0, $cmid);
        $cm = get_coursemodule_from_id('resource', $cmid, 0, false, MUST_EXIST);
        $this->assertSame('arbeitsblatt.pdf', $cm->name);
        $this->assertEquals(COMPLETION_TRACKING_AUTOMATIC, $cm->completion);
        $this->assertEquals(1, $cm->completionview);

        $dateien = get_file_storage()->get_area_files(
            \context_module::instance($cmid)->id,
            'mod_resource',
            'content',
            0,
            'id',
            false
        );
        $this->assertCount(1, $dateien);
    }

    /**
     * Without completion tracking in the course no completion is set.
     */
    public function test_material_ohne_abschluss_im_kurs(): void {
        $this->resetAfterTest();
        $this->setAdminUser();
        $course = $this->getDataGenerator()->create_course(['enablecompletion' => 0]);

        $cmid = manager::create_resource_with_file($course->id, 1, $this->entwurf_mit_datei(), 'Mein Material', true);

        $cm = get_coursemodule_from_id('resource', $cmid, 0, false, MUST_EXIST);
        $this->assertSame('Mein Material', $cm->name);
        $this->assertEquals(COMPLETION_TRACKING_NONE, $cm->completion);
    }

    /**
     * Without a file nothing is created.
     */
    public function test_material_ohne_datei(): void {
        $this->resetAfterTest();
        $this->setAdminUser();
        $course = $this->getDataGenerator()->create_course();

        $this->assertSame(0, manager::create_resource_with_file($course->id, 1, file_get_unused_draft_itemid()));
    }

    /**
     * Dropping an activity at the end of a section keeps it in that section.
     */
    public function test_verschieben_ans_abschnittsende(): void {
        $this->resetAfterTest();
        $this->setAdminUser();
        $generator = $this->getDataGenerator();
        $course = $generator->create_course(['numsections' => 2], ['createsections' => true]);
        $a = $generator->create_module('page', ['course' => $course->id, 'section' => 1]);
        $b = $generator->create_module('page', ['course' => $course->id, 'section' => 1]);
        $c = $generator->create_module('page', ['course' => $course->id, 'section' => 2]);

        // Die Oberfläche übergibt als Ziel die erste Aktivität des nächsten Abschnitts.
        local_kursassistent_external::move_activity($course->id, (int) $a->cmid, 1, (int) $c->cmid);

        $modinfo = get_fast_modinfo($course->id);
        $this->assertEquals(1, $modinfo->get_cm($a->cmid)->sectionnum);
        $this->assertEquals([(int) $b->cmid, (int) $a->cmid], array_map('intval', $modinfo->get_sections()[1]));
    }

    /**
     * A submitted assignment without grade is reported as waiting for grading.
     */
    public function test_aufgabe_zu_bewerten(): void {
        $this->resetAfterTest();
        $generator = $this->getDataGenerator();
        $course = $generator->create_course();
        $student = $generator->create_and_enrol($course, 'student');
        $assign = $generator->create_module('assign', ['course' => $course->id]);

        $this->assertSame([], statistics::aufgaben_zu_bewerten((int) $assign->id));

        $this->setUser($student);
        $assigngen = $generator->get_plugin_generator('mod_assign');
        $assigngen->create_submission([
            'userid' => $student->id,
            'assignid' => $assign->id,
            'status' => 'submitted',
            'onlinetext' => 'Antwort',
        ]);

        $this->assertArrayHasKey((int) $student->id, statistics::aufgaben_zu_bewerten((int) $assign->id));
    }

    /**
     * Only addresses of the own PeerTube server are turned into an embed address.
     */
    public function test_peertube_embed_url(): void {
        $this->resetAfterTest();
        set_config('instanceurl', 'https://tube.example.org', 'peertubeoauth');

        $this->assertSame(
            'https://tube.example.org/videos/embed/abc123',
            manager::peertube_embed_url('https://tube.example.org/w/abc123')
        );
        $this->assertSame(
            'https://tube.example.org/videos/embed/abc123',
            manager::peertube_embed_url('https://tube.example.org/videos/watch/abc123')
        );
        $this->assertNull(manager::peertube_embed_url('https://evil.example.com/w/abc123'));
        $this->assertNull(manager::peertube_embed_url('javascript:alert(1)'));
        $this->assertNull(manager::peertube_embed_url('https://tube.example.org/other/abc123'));
    }

    /**
     * A video as link activity gets the view completion and the embed display on the own PeerTube.
     */
    public function test_video_als_link_aktivitaet(): void {
        global $DB;

        $this->resetAfterTest();
        $this->setAdminUser();
        set_config('instanceurl', 'https://tube.example.org', 'peertubeoauth');
        $course = $this->getDataGenerator()->create_course(['enablecompletion' => 1]);
        $type = (object) ['titel' => 'Video'];

        $cmid = manager::create_video_activity(
            $course->id,
            1,
            $type,
            'https://tube.example.org/w/abc123',
            'Mein Video',
            manager::VIDEO_URL
        );

        $cm = get_coursemodule_from_id('url', $cmid, 0, false, MUST_EXIST);
        $this->assertSame('Mein Video', $cm->name);
        $this->assertEquals(COMPLETION_TRACKING_AUTOMATIC, $cm->completion);
        $this->assertEquals(1, $cm->completionview);
        $url = $DB->get_record('url', ['id' => $cm->instance], '*', MUST_EXIST);
        $this->assertSame('https://tube.example.org/videos/embed/abc123', $url->externalurl);
        $this->assertEquals(RESOURCELIB_DISPLAY_EMBED, $url->display);
    }

    /**
     * An invalid address is refused.
     */
    public function test_video_adresse_ungueltig(): void {
        $this->resetAfterTest();
        $this->setAdminUser();
        $course = $this->getDataGenerator()->create_course();

        $this->expectException(\moodle_exception::class);
        $type = (object) ['titel' => 'Video'];
        manager::create_video_activity($course->id, 1, $type, 'javascript:alert(1)', '', manager::VIDEO_URL);
    }
}
