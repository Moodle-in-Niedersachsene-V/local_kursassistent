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

use local_kursassistent\hook_callbacks\workplanner_callback;

/**
 * Tests for the learning information of the sections in the work planner.
 *
 * @package    local_kursassistent
 * @category   test
 * @copyright  2026 Moodle in Niedersachsen e. V.
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 * @covers     \local_kursassistent\hook_callbacks\workplanner_callback::collect_sectioninfos
 */
final class sectioninfo_test extends \advanced_testcase {
    /**
     * Only visible text-only learning information appears, joined per section.
     */
    public function test_lerninformationen_je_abschnitt(): void {
        $this->resetAfterTest();
        $generator = $this->getDataGenerator();
        $course = $generator->create_course(['numsections' => 2], ['createsections' => true]);
        $student = $generator->create_and_enrol($course, 'student');

        $kopf = '<h4><span class="local-kursassistent-label-icon"></span> %s</h4><p>%s</p>';
        $generator->create_module('label', [
            'course' => $course->id, 'section' => 1, 'intro' => sprintf($kopf, 'Lernziele', 'Brüche addieren'),
        ]);
        $generator->create_module('label', [
            'course' => $course->id, 'section' => 1, 'intro' => sprintf($kopf, 'Zeitraum', 'zwei Wochen'),
        ]);
        // Hidden information, a file material and a plain text block are not reported.
        $generator->create_module('label', [
            'course' => $course->id, 'section' => 2, 'visible' => 0, 'intro' => sprintf($kopf, 'Geheim', 'nicht sichtbar'),
        ]);
        $generator->create_module('label', [
            'course' => $course->id, 'section' => 2,
            'intro' => sprintf($kopf, 'Materialien', '<a href="https://example.org/a.pdf">a.pdf</a>'),
        ]);
        $generator->create_module('label', ['course' => $course->id, 'section' => 2, 'intro' => '<p>Normaler Text</p>']);

        $ergebnis = workplanner_callback::collect_sectioninfos($course->id, $student->id);

        $this->assertCount(1, $ergebnis);
        $sectionid = (int) get_fast_modinfo($course->id)->get_section_info(1)->id;
        $this->assertArrayHasKey($sectionid, $ergebnis);
        $text = $ergebnis[$sectionid]['text'];
        $this->assertStringContainsString('Lernziele', $text);
        $this->assertStringContainsString('Zeitraum', $text);
        $this->assertLessThan(strpos($text, 'Zeitraum'), strpos($text, 'Lernziele'));
        $this->assertStringNotContainsString('nicht sichtbar', $text);
    }
}
